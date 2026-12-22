"""Milestone 3: Source reliability scoring over time.

Scores each source (DRONE_A, DRONE_B, SAT_A, GROUND_A) from 5 components:
1. Spatial neighbour agreement
2. Cross-source agreement on overlapping (cell_idx, event_step)
3. Physical plausibility (non-burnable cells should read low; extreme jumps penalized)
4. Latency penalty (lower latency => higher score)
5. Accuracy against CAL01 truth (ONLY using packets with available_step <= t)

Strictly causal: all packet access flows through `get_gated_snapshot`.
"""

from __future__ import annotations

from typing import Any

import numpy as np
import pandas as pd

from src.config import GRID_SIZE, SOURCES, idx_to_rc
from src.packet_gate import GatedSnapshot, get_gated_snapshot


def _neighbour_agreement(df: pd.DataFrame) -> dict[str, float]:
    scores: dict[str, float] = {}
    for src in SOURCES:
        sub = df[df["source_id"] == src]
        if sub.empty:
            scores[src] = 0.5
            continue
        # Compare cell readings at the latest few event_steps with spatial neighbours (dist <= 2)
        recent = sub[sub["event_step"] >= sub["event_step"].max() - 10]
        if len(recent) < 4:
            scores[src] = 0.65
            continue
        cell_vals = recent.groupby("cell_idx")["thermal_fraction"].mean().to_dict()
        keys = list(cell_vals.keys())
        rc_map = {k: idx_to_rc(k) for k in keys}
        diffs = []
        for k in keys:
            r, c = rc_map[k]
            v = cell_vals[k]
            for dr in range(-2, 3):
                for dc in range(-2, 3):
                    if dr == 0 and dc == 0:
                        continue
                    nr, nc = r + dr, c + dc
                    if 0 <= nr < GRID_SIZE and 0 <= nc < GRID_SIZE:
                        nk = nr * GRID_SIZE + nc
                        if nk in cell_vals:
                            diffs.append(abs(v - cell_vals[nk]))
        scores[src] = float(np.clip(1.0 - (np.mean(diffs) if diffs else 0.2), 0.1, 1.0))
    return scores


def _cross_source_agreement(df: pd.DataFrame) -> dict[str, float]:
    scores: dict[str, float] = {}
    if df.empty:
        return {s: 0.5 for s in SOURCES}
    # Median consensus per (cell_idx, event_step)
    consensus = df.groupby(["cell_idx", "event_step"])["thermal_fraction"].agg(["median", "count"]).reset_index()
    multi = consensus[consensus["count"] >= 2]
    if multi.empty:
        return {s: 0.65 for s in SOURCES}
    merged = df.merge(multi[["cell_idx", "event_step", "median"]], on=["cell_idx", "event_step"], how="inner")
    merged["abs_err"] = (merged["thermal_fraction"] - merged["median"]).abs()
    for src in SOURCES:
        sub = merged[merged["source_id"] == src]
        if sub.empty:
            scores[src] = 0.55
        else:
            scores[src] = float(np.clip(1.0 - sub["abs_err"].mean() * 1.4, 0.05, 1.0))
    return scores


def _physical_plausibility(df: pd.DataFrame, burnable_arr: np.ndarray) -> dict[str, float]:
    scores: dict[str, float] = {}
    for src in SOURCES:
        sub = df[df["source_id"] == src]
        if sub.empty:
            scores[src] = 0.5
            continue
        is_burnable = burnable_arr[sub["cell_idx"].to_numpy(dtype=int)]
        non_burn_readings = sub.loc[is_burnable == 0, "thermal_fraction"]
        # Non-burnable cells (water/rock) should have low thermal values
        if len(non_burn_readings) > 0:
            nb_penalty = float(np.clip(non_burn_readings.mean() * 1.2, 0.0, 0.7))
        else:
            nb_penalty = 0.0
        # Also penalize excessive imputed / missing packets
        imp_rate = float(sub["thermal_was_imputed"].mean()) if "thermal_was_imputed" in sub.columns else 0.0
        scores[src] = float(np.clip(1.0 - nb_penalty - 0.35 * imp_rate, 0.1, 1.0))
    return scores


def _latency_score(df: pd.DataFrame) -> dict[str, float]:
    scores: dict[str, float] = {}
    for src in SOURCES:
        sub = df[df["source_id"] == src]
        if sub.empty:
            scores[src] = 0.4
            continue
        mean_lat = float(sub["latency_steps"].mean())
        scores[src] = float(np.clip(np.exp(-mean_lat / 7.5), 0.1, 1.0))
    return scores


def _cal01_truth_score(
    df_cal: pd.DataFrame,
    cal_truth_df: pd.DataFrame,
    cutoff_step: int,
) -> dict[str, float]:
    """Compare gated CAL01 packets against CAL01 truth up to cutoff_step ONLY."""
    scores: dict[str, float] = {s: 0.6 for s in SOURCES}
    if df_cal.empty or cal_truth_df.empty:
        return scores

    # Restrict strictly to truth checkpoints <= cutoff_step (no future truth!)
    truth_sub = cal_truth_df[cal_truth_df["cutoff_step"] <= cutoff_step].copy()
    if truth_sub.empty:
        return scores

    truth_sub["cell_idx"] = truth_sub["cell_id"].astype(str).str.lstrip("C").astype(int)
    # Expected nominal thermal signature for each true state
    # burning_now=1 -> ~0.86, affected_now=1 & not burning (burnt) -> ~0.34, unburnt -> ~0.08
    truth_sub["expected_thermal"] = np.where(
        truth_sub["burning_now"] == 1,
        0.86,
        np.where(truth_sub["affected_now"] == 1, 0.34, 0.08),
    )

    merged = df_cal.merge(
        truth_sub[["cutoff_step", "cell_idx", "expected_thermal"]],
        left_on=["event_step", "cell_idx"],
        right_on=["cutoff_step", "cell_idx"],
        how="inner",
    )
    if merged.empty:
        return scores

    merged["abs_err"] = (merged["thermal_fraction"] - merged["expected_thermal"]).abs()
    for src in SOURCES:
        sub = merged[merged["source_id"] == src]
        if not sub.empty:
            mae = float(sub["abs_err"].mean())
            scores[src] = float(np.clip(1.0 - mae * 1.65, 0.05, 1.0))
    return scores


def score_sources_at_step(
    snap: GatedSnapshot,
    burnable_arr: np.ndarray,
    cal_snap: GatedSnapshot | None = None,
    cal_truth_df: pd.DataFrame | None = None,
) -> dict[str, dict[str, float]]:
    """Compute per-source composite reliability score + component breakdown."""
    df = snap.thermal_packets
    nb = _neighbour_agreement(df)
    xs = _cross_source_agreement(df)
    pl = _physical_plausibility(df, burnable_arr)
    lt = _latency_score(df)

    if cal_snap is not None and cal_truth_df is not None:
        tr = _cal01_truth_score(cal_snap.thermal_packets, cal_truth_df, cal_snap.cutoff_step)
    else:
        tr = {s: 0.6 for s in SOURCES}

    out: dict[str, dict[str, float]] = {}
    for src in SOURCES:
        sub = df[df["source_id"] == src]
        composite = 0.22 * nb[src] + 0.24 * xs[src] + 0.16 * pl[src] + 0.16 * lt[src] + 0.22 * tr[src]
        out[src] = {
            "reliability": round(float(np.clip(composite, 0.05, 0.99)), 4),
            "neighbour_agreement": round(nb[src], 4),
            "cross_source_agreement": round(xs[src], 4),
            "physical_plausibility": round(pl[src], 4),
            "latency_score": round(lt[src], 4),
            "cal01_truth_score": round(tr[src], 4),
            "mean_latency_steps": round(float(sub["latency_steps"].mean()) if not sub.empty else 0.0, 2),
            "packet_count": int(len(sub)),
        }
    return out


def compute_reliability_timeline(
    thermal_df: pd.DataFrame,
    weather_df: pd.DataFrame,
    cal_truth_df: pd.DataFrame,
    burnable_arr: np.ndarray,
    scenario_id: str,
    steps: list[int] | None = None,
) -> list[dict[str, Any]]:
    """Compute reliability scores over time for a scenario (strictly causal)."""
    if steps is None:
        steps = list(range(6, 67, 6))
    timeline = []
    for t in steps:
        snap = get_gated_snapshot(thermal_df, weather_df, scenario_id, t)
        cal_snap = (
            snap if scenario_id == "CAL01" else get_gated_snapshot(thermal_df, weather_df, "CAL01", t)
        )
        scores = score_sources_at_step(snap, burnable_arr, cal_snap=cal_snap, cal_truth_df=cal_truth_df)
        timeline.append({"step": t, "sources": scores})
    return timeline
