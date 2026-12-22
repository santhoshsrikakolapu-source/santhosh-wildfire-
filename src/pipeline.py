"""End-to-end FIRELINE: BLACKOUT pipeline orchestrator.

Runs Milestones 1-7 and saves precomputed JSON + CSV artifacts into `results/`
so the web dashboard loads instantaneously offline.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import numpy as np

from src.cleaning import load_and_clean_all
from src.config import (
    BASE_SEED,
    CHECKPOINT_STEPS,
    DATA_DIR,
    EXPORTS_DIR,
    RESULTS_DIR,
    SCENARIOS,
    is_synthetic_data,
)
from src.containment import evaluate_containment
from src.export import export_blind_predictions
from src.forecast import train_and_evaluate_forecasts
from src.generate_synthetic import generate_all
from src.packet_gate import audit_reference_weather, get_gated_snapshot
from src.reconstruction import belief_to_summary, reconstruct_belief
from src.reliability import compute_reliability_timeline, score_sources_at_step


def _arr_to_list(arr: np.ndarray, decimals: int = 3) -> list[float]:
    return np.round(arr, decimals).tolist()


def _ensure_data_present() -> None:
    required = [
        DATA_DIR / "thermal_packets.csv",
        DATA_DIR / "weather_packets.csv",
        DATA_DIR / "calibration_truth.csv",
        DATA_DIR / "core_reference" / "terrain.csv",
        DATA_DIR / "core_reference" / "resources.csv",
        DATA_DIR / "core_reference" / "weather.csv",
    ]
    if not all(p.exists() for p in required):
        print("[pipeline] Missing CSVs in data/. Generating clearly labeled SYNTHETIC dataset...")
        generate_all()


def run_pipeline(results_dir: Path = RESULTS_DIR, n_eval_seeds: int = 50) -> dict[str, Any]:
    _ensure_data_present()
    results_dir.mkdir(parents=True, exist_ok=True)
    EXPORTS_DIR.mkdir(parents=True, exist_ok=True)

    print("[1/7] Cleaning data...")
    bundle = load_and_clean_all()
    terrain = bundle.terrain
    terrain_arrays = {
        "elev_m": terrain["elevation_m"].to_numpy(dtype=np.float64),
        "slope_deg": terrain["slope_deg"].to_numpy(dtype=np.float64),
        "fuel": terrain["fuel_load"].to_numpy(dtype=np.float64),
        "moisture": terrain["moisture"].to_numpy(dtype=np.float64),
        "burnable": terrain["burnable"].to_numpy(dtype=np.int8),
    }

    print("[2/7] Auditing packet gate & reference weather leakage...")
    weather_audit = audit_reference_weather(bundle.weather_reference_raw, max_checkpoint_step=max(CHECKPOINT_STEPS))
    bundle.report["weather_reference_audit"] = weather_audit

    print("[3/7] Computing causal source reliability timelines...")
    reliability_timelines: dict[str, list[dict[str, Any]]] = {}
    for scen in SCENARIOS:
        reliability_timelines[scen] = compute_reliability_timeline(
            bundle.thermal_packets,
            bundle.weather_packets,
            bundle.calibration_truth,
            terrain_arrays["burnable"],
            scenario_id=scen,
            steps=list(range(6, 67, 6)),
        )

    print("[4/7] Reconstructing Bayesian state beliefs...")
    beliefs_by_scen: dict[str, dict[int, Any]] = {s: {} for s in SCENARIOS}
    belief_summaries: dict[str, list[dict[str, Any]]] = {s: [] for s in SCENARIOS}

    for scen in SCENARIOS:
        for cp in CHECKPOINT_STEPS:
            snap = get_gated_snapshot(bundle.thermal_packets, bundle.weather_packets, scen, cp)
            cal_snap = snap if scen == "CAL01" else get_gated_snapshot(bundle.thermal_packets, bundle.weather_packets, "CAL01", cp)
            src_scores = score_sources_at_step(snap, terrain_arrays["burnable"], cal_snap=cal_snap, cal_truth_df=bundle.calibration_truth)
            b = reconstruct_belief(snap, src_scores, terrain_arrays)
            beliefs_by_scen[scen][cp] = b
            belief_summaries[scen].append(belief_to_summary(b))

    print("[5/7] Training & evaluating forecasts (LOCO + inner-OOF isotonic calibration)...")
    cal_beliefs = beliefs_by_scen["CAL01"]
    blind_beliefs = {s: beliefs_by_scen[s] for s in ("BLIND01", "BLIND02")}
    f_bundle = train_and_evaluate_forecasts(
        cal_beliefs=cal_beliefs,
        cal_truth_df=bundle.calibration_truth,
        blind_beliefs=blind_beliefs,
        terrain_arrays=terrain_arrays,
        seed=BASE_SEED,
    )

    print(f"[6/7] Running paired containment evaluation ({n_eval_seeds} eval seeds)...")
    # Evaluate on CAL01 step 30 (active expanding front)
    containment_res = evaluate_containment(
        belief=cal_beliefs[30],
        forecast_new6=f_bundle.cal01_oof_predictions[30]["new_affected_6"],
        terrain_arrays=terrain_arrays,
        resources_df=bundle.resources,
        n_eval_seeds=n_eval_seeds,
        n_tune_seeds=12,
    )

    print("[7/7] Exporting blind predictions CSV & precomputed JSONs...")
    exported_files = export_blind_predictions(f_bundle.blind_predictions, output_dir=EXPORTS_DIR)

    # Save data quality & weather audit
    (results_dir / "data_quality.json").write_text(json.dumps(bundle.report, indent=2), encoding="utf-8")

    # Save reliability
    (results_dir / "reliability.json").write_text(
        json.dumps(
            {
                "is_synthetic": is_synthetic_data(),
                "sensor_sources": bundle.sensor_sources.to_dict(orient="records"),
                "timelines": reliability_timelines,
            },
            indent=2,
        ),
        encoding="utf-8",
    )

    # Save metrics
    (results_dir / "metrics.json").write_text(
        json.dumps(
            {
                "is_synthetic": is_synthetic_data(),
                "validation_note": f_bundle.validation_note,
                "hybrid": f_bundle.metrics_hybrid,
                "ca_only": f_bundle.metrics_ca_only,
                "belief_only": f_bundle.metrics_belief_only,
                "per_checkpoint": f_bundle.per_checkpoint_metrics,
                "belief_summaries": belief_summaries,
            },
            indent=2,
        ),
        encoding="utf-8",
    )

    # Save containment
    (results_dir / "containment.json").write_text(json.dumps(containment_res, indent=2), encoding="utf-8")

    # Save compact static terrain for canvas overlays
    (results_dir / "terrain.json").write_text(
        json.dumps(
            {
                "grid_size": 64,
                "elevation_m": _arr_to_list(terrain_arrays["elev_m"], 1),
                "fuel": _arr_to_list(terrain_arrays["fuel"], 2),
                "burnable": terrain_arrays["burnable"].tolist(),
                "resources": bundle.resources.to_dict(orient="records"),
            }
        ),
        encoding="utf-8",
    )

    # Save per-scenario, per-checkpoint grids (strictly OOF for CAL01!)
    grids_dir = results_dir / "grids"
    grids_dir.mkdir(parents=True, exist_ok=True)
    cal_truth = bundle.calibration_truth.copy()
    cal_truth["cell_idx"] = cal_truth["cell_id"].astype(str).str.lstrip("C").astype(int)

    for scen in SCENARIOS:
        for cp in CHECKPOINT_STEPS:
            b = beliefs_by_scen[scen][cp]
            preds = (
                f_bundle.cal01_oof_predictions[cp]
                if scen == "CAL01"
                else f_bundle.blind_predictions[scen][cp]
            )
            payload: dict[str, Any] = {
                "scenario_id": scen,
                "cutoff_step": cp,
                "is_synthetic": is_synthetic_data(),
                "is_out_of_fold": scen == "CAL01",
                "summary": belief_to_summary(b),
                "belief": {
                    "p_burning": _arr_to_list(b.p_burning, 3),
                    "p_burnt": _arr_to_list(b.p_burnt, 3),
                    "p_affected": _arr_to_list(b.p_affected, 3),
                    "uncertainty": _arr_to_list(b.uncertainty, 3),
                },
                "forecast": {
                    "burning_now": _arr_to_list(preds["burning_now"], 3),
                    "affected_now": _arr_to_list(preds["affected_now"], 3),
                    "new_affected_3": _arr_to_list(preds["new_affected_3"], 3),
                    "new_affected_6": _arr_to_list(preds["new_affected_6"], 3),
                },
            }
            if scen == "CAL01":
                sub = cal_truth[cal_truth["cutoff_step"] == cp].sort_values("cell_idx")
                payload["truth"] = {
                    "burning_now": sub["burning_now"].astype(int).tolist(),
                    "affected_now": sub["affected_now"].astype(int).tolist(),
                    "new_affected_3": sub["new_affected_3"].astype(int).tolist(),
                    "new_affected_6": sub["new_affected_6"].astype(int).tolist(),
                }
            (grids_dir / f"{scen}_{cp}.json").write_text(json.dumps(payload), encoding="utf-8")

    # Overview bundle
    overview = {
        "is_synthetic": is_synthetic_data(),
        "data_label": "SYNTHETIC" if is_synthetic_data() else "REAL",
        "scenarios": bundle.scenario_catalog.to_dict(orient="records"),
        "checkpoints": CHECKPOINT_STEPS,
        "dq_totals": bundle.report["totals"],
        "weather_audit": weather_audit,
        "headline_metrics": {
            "new_affected_3_auc": f_bundle.metrics_hybrid["new_affected_3"]["auc"],
            "new_affected_6_auc": f_bundle.metrics_hybrid["new_affected_6"]["auc"],
            "new_affected_6_brier": f_bundle.metrics_hybrid["new_affected_6"]["brier"],
            "containment_improvement_pct": containment_res["comparison"]["mean_pct_improvement"],
            "containment_ci_95": [containment_res["comparison"]["ci_95_low"], containment_res["comparison"]["ci_95_high"]],
            "wins_ties_losses": f"{containment_res['comparison']['wins']}-{containment_res['comparison']['ties']}-{containment_res['comparison']['losses']}",
        },
        "exports": [Path(p).name for p in exported_files],
    }
    (results_dir / "overview.json").write_text(json.dumps(overview, indent=2), encoding="utf-8")

    print("[DONE] Pipeline complete. Results saved to:", results_dir)
    return overview


if __name__ == "__main__":
    run_pipeline()
