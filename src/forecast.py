"""Milestone 5: Calibrated wildfire spread forecasting.

Combines:
1. Cellular-automaton (CA) Monte Carlo simulation (slope, fuel, moisture, wind alignment)
2. Gradient Boosting (`HistGradientBoostingClassifier`) trained on CAL01 features

Strict anti-leakage validation:
- Leave-one-checkpoint-out (LOCO) validation across CAL01 checkpoints [18, 30, 42, 54, 66].
- Isotonic calibration is fit ONLY on inner out-of-fold predictions of the training
  checkpoints, NEVER on the held-out checkpoint.
- For CAL01, predictions and beliefs reported to the UI are STRICTLY out-of-fold.
- Explicit disclosure: all checkpoints come from a single fire (CAL01), so CV metrics
  are optimistic for unseen fires.

Post-processing invariants:
- Non-burnable cells receive probability 0.
- affected_now >= burning_now
- new_affected_6 >= new_affected_3
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.isotonic import IsotonicRegression
from sklearn.metrics import brier_score_loss, log_loss, roc_auc_score

from src.config import CELL_SIZE_M, CHECKPOINT_STEPS, GRID_SIZE, NUM_CELLS
from src.reconstruction import BeliefState

TARGETS = ["burning_now", "affected_now", "new_affected_3", "new_affected_6"]


def _neighbors_offsets():
    return [
        (-1, 0, 1.0), (1, 0, 1.0), (0, -1, 1.0), (0, 1, 1.0),
        (-1, -1, 1.4142), (-1, 1, 1.4142), (1, -1, 1.4142), (1, 1, 1.4142),
    ]


def run_ca_monte_carlo(
    belief: BeliefState,
    terrain_arrays: dict[str, np.ndarray],
    n_rollouts: int = 24,
    horizon_steps: int = 6,
    seed: int = 42,
) -> dict[str, np.ndarray]:
    """Run Monte Carlo CA rollouts initialized from the Bayesian belief state."""
    rng = np.random.default_rng(seed)
    burnable = terrain_arrays["burnable"].reshape(GRID_SIZE, GRID_SIZE)
    fuel = terrain_arrays["fuel"].reshape(GRID_SIZE, GRID_SIZE)
    moisture = terrain_arrays["moisture"].reshape(GRID_SIZE, GRID_SIZE)
    elev = terrain_arrays["elev_m"].reshape(GRID_SIZE, GRID_SIZE)

    ws = float(belief.weather_summary.get("wind_speed_ms", 6.0))
    wd_rad = np.radians(float(belief.weather_summary.get("wind_dir_deg", 90.0)))
    wx, wy = np.sin(wd_rad), -np.cos(wd_rad)
    rh = float(belief.weather_summary.get("rel_humidity_pct", 25.0))

    # Precompute directional spread probability base matrices for 8 neighbours
    moist_factor = np.clip(1.25 - 1.7 * moisture - 0.008 * rh, 0.15, 1.1)
    offsets = _neighbors_offsets()
    p_dir = []
    for dr, dc, dist in offsets:
        ux, uy = dc / dist, dr / dist
        wind_align = ux * wx + uy * wy
        wind_factor = np.exp(0.11 * ws * wind_align)

        # Elevation difference elev[target] - elev[source]
        src_elev = np.roll(elev, shift=(dr, dc), axis=(0, 1))
        dz = elev - src_elev
        slope_rad = np.arctan(dz / (dist * CELL_SIZE_M))
        slope_factor = np.exp(2.0 * np.maximum(-0.3, np.sin(slope_rad)))

        p_mat = 0.105 * fuel * wind_factor * slope_factor * moist_factor / (dist ** 0.75)
        p_mat = np.clip(p_mat, 0.004, 0.72) * (burnable == 1)
        p_dir.append((dr, dc, p_mat))

    # Initial belief arrays on grid
    p_b = belief.p_burning.reshape(GRID_SIZE, GRID_SIZE)
    p_a = belief.p_affected.reshape(GRID_SIZE, GRID_SIZE)

    acc_new3 = np.zeros((GRID_SIZE, GRID_SIZE), dtype=np.float64)
    acc_new6 = np.zeros((GRID_SIZE, GRID_SIZE), dtype=np.float64)
    burn_dur_grid = (3 + np.round(3.5 * fuel)).astype(np.int16)

    for _ in range(n_rollouts):
        u = rng.random((GRID_SIZE, GRID_SIZE))
        state = np.zeros((GRID_SIZE, GRID_SIZE), dtype=np.int8)
        state[u < p_b] = 1
        state[(u >= p_b) & (u < p_a)] = 2
        state[burnable == 0] = 0
        init_unburnt = state == 0
        age = np.where(state == 1, rng.integers(1, 3, size=(GRID_SIZE, GRID_SIZE)), 0)

        for step in range(1, horizon_steps + 1):
            burning = state == 1
            if not burning.any():
                break
            # Probability that an unburnt cell stays unburnt across all burning neighbors
            surv = np.ones((GRID_SIZE, GRID_SIZE), dtype=np.float64)
            for dr, dc, p_mat in p_dir:
                src_burn = np.roll(burning, shift=(dr, dc), axis=(0, 1))
                # Clear wrap-around border artifacts
                if dr == -1:
                    src_burn[-1, :] = False
                elif dr == 1:
                    src_burn[0, :] = False
                if dc == -1:
                    src_burn[:, -1] = False
                elif dc == 1:
                    src_burn[:, 0] = False
                surv *= np.where(src_burn, 1.0 - p_mat, 1.0)

            ignite_prob = 1.0 - surv
            new_ign = init_unburnt & (state == 0) & (rng.random((GRID_SIZE, GRID_SIZE)) < ignite_prob)
            # Also allow secondary hop ignition on any currently unburnt cell
            new_ign2 = (state == 0) & (rng.random((GRID_SIZE, GRID_SIZE)) < ignite_prob)
            ign = new_ign | new_ign2

            # Burnout
            age = np.where(burning, age + 1, age)
            burn_out = burning & (age > burn_dur_grid)
            state[burn_out] = 2
            state[ign] = 1
            age[ign] = 1

            if step == 3:
                acc_new3 += (init_unburnt & (state >= 1)).astype(np.float64)
            if step == 6:
                acc_new6 += (init_unburnt & (state >= 1)).astype(np.float64)

        if horizon_steps < 6:
            acc_new6 += (init_unburnt & (state >= 1)).astype(np.float64)

    sim_new3 = np.clip((acc_new3 / max(n_rollouts, 1)).ravel(), 0.0, 1.0)
    sim_new6 = np.maximum(sim_new3, np.clip((acc_new6 / max(n_rollouts, 1)).ravel(), 0.0, 1.0))

    return {
        "burning_now": belief.p_burning.copy(),
        "affected_now": belief.p_affected.copy(),
        "new_affected_3": sim_new3,
        "new_affected_6": sim_new6,
    }


def build_feature_matrix(
    belief: BeliefState,
    ca_preds: dict[str, np.ndarray],
    terrain_arrays: dict[str, np.ndarray],
) -> np.ndarray:
    """Build (4096, F) feature matrix from strictly causal belief + CA MC + terrain."""
    p_b = belief.p_burning.reshape(GRID_SIZE, GRID_SIZE)
    p_a = belief.p_affected.reshape(GRID_SIZE, GRID_SIZE)

    # Local max / mean burning probability in 3x3 neighbourhood
    nb_max_b = np.zeros_like(p_b)
    nb_sum_b = np.zeros_like(p_b)
    for dr in (-1, 0, 1):
        for dc in (-1, 0, 1):
            if dr == 0 and dc == 0:
                continue
            shifted = np.roll(p_b, shift=(dr, dc), axis=(0, 1))
            nb_max_b = np.maximum(nb_max_b, shifted)
            nb_sum_b += shifted
    nb_mean_b = nb_sum_b / 8.0

    # Distance to highest-probability burning cell (nearest active front approx)
    fuel = terrain_arrays["fuel"].ravel()
    slope = terrain_arrays["slope_deg"].ravel()
    moisture = terrain_arrays["moisture"].ravel()
    burnable = terrain_arrays["burnable"].ravel()
    elev = terrain_arrays["elev_m"].ravel()

    ws = np.full(NUM_CELLS, float(belief.weather_summary.get("wind_speed_ms", 6.0)))
    rh = np.full(NUM_CELLS, float(belief.weather_summary.get("rel_humidity_pct", 25.0)))
    t_arr = np.full(NUM_CELLS, float(belief.cutoff_step))

    X = np.column_stack(
        [
            belief.p_burning,
            belief.p_burnt,
            belief.p_affected,
            belief.uncertainty,
            belief.obs_count.astype(np.float64),
            ca_preds["new_affected_3"],
            ca_preds["new_affected_6"],
            nb_max_b.ravel(),
            nb_mean_b.ravel(),
            fuel,
            slope,
            moisture,
            elev,
            burnable,
            ws,
            rh,
            t_arr,
        ]
    )
    return X.astype(np.float32)


def enforce_constraints(
    preds: dict[str, np.ndarray],
    burnable: np.ndarray,
) -> dict[str, np.ndarray]:
    """Enforce monotonicity and non-burnable invariants."""
    nb_mask = burnable.ravel() == 0
    out = {}
    for k in TARGETS:
        arr = np.clip(np.asarray(preds[k], dtype=np.float64), 0.0, 1.0)
        arr[nb_mask] = 0.0
        out[k] = arr
    out["affected_now"] = np.maximum(out["affected_now"], out["burning_now"])
    out["new_affected_6"] = np.maximum(out["new_affected_6"], out["new_affected_3"])
    return out


def _safe_auc(y_true: np.ndarray, y_prob: np.ndarray) -> float | None:
    if len(np.unique(y_true)) < 2:
        return None
    return round(float(roc_auc_score(y_true, y_prob)), 4)


def _calibration_curve_bins(y_true: np.ndarray, y_prob: np.ndarray, n_bins: int = 8) -> list[dict[str, float]]:
    bins = np.linspace(0.0, 1.0, n_bins + 1)
    out = []
    for i in range(n_bins):
        lo, hi = bins[i], bins[i + 1]
        if i == n_bins - 1:
            mask = (y_prob >= lo) & (y_prob <= hi)
        else:
            mask = (y_prob >= lo) & (y_prob < hi)
        cnt = int(mask.sum())
        if cnt > 0:
            out.append(
                {
                    "bin_center": round(float((lo + hi) / 2.0), 3),
                    "mean_pred": round(float(y_prob[mask].mean()), 4),
                    "mean_true": round(float(y_true[mask].mean()), 4),
                    "count": cnt,
                }
            )
    return out


def compute_metrics(
    y_true_dict: dict[str, np.ndarray],
    y_prob_dict: dict[str, np.ndarray],
    burnable: np.ndarray,
) -> dict[str, dict[str, Any]]:
    mask = burnable.ravel() == 1
    out: dict[str, dict[str, Any]] = {}
    for t in TARGETS:
        yt = y_true_dict[t][mask]
        yp = np.clip(y_prob_dict[t][mask], 1e-6, 1.0 - 1e-6)
        out[t] = {
            "brier": round(float(brier_score_loss(yt, yp)), 5),
            "log_loss": round(float(log_loss(yt, yp, labels=[0, 1])), 5),
            "auc": _safe_auc(yt, yp),
            "base_rate": round(float(yt.mean()), 4),
            "mean_pred": round(float(yp.mean()), 4),
            "calibration_curve": _calibration_curve_bins(yt, yp, n_bins=8),
        }
    return out


def _fit_isotonic_safe(oof_raw: np.ndarray, oof_y: np.ndarray) -> IsotonicRegression | None:
    if len(np.unique(oof_y)) < 2 or len(oof_raw) < 20:
        return None
    iso = IsotonicRegression(y_min=0.0, y_max=1.0, out_of_bounds="clip")
    iso.fit(oof_raw, oof_y)
    return iso


def _make_gbdt(seed: int = 42) -> HistGradientBoostingClassifier:
    return HistGradientBoostingClassifier(
        max_iter=85,
        learning_rate=0.07,
        max_depth=4,
        min_samples_leaf=24,
        l2_regularization=1.2,
        random_state=seed,
    )


def _blend_with_ca(target: str, model_prob: np.ndarray, ca_prob: np.ndarray) -> np.ndarray:
    if target in ("burning_now", "affected_now"):
        return 0.65 * model_prob + 0.35 * ca_prob
    return 0.55 * model_prob + 0.45 * ca_prob


@dataclass
class ForecastBundle:
    cal01_oof_predictions: dict[int, dict[str, np.ndarray]]
    blind_predictions: dict[str, dict[int, dict[str, np.ndarray]]]
    metrics_hybrid: dict[str, dict[str, Any]]
    metrics_ca_only: dict[str, dict[str, Any]]
    metrics_belief_only: dict[str, dict[str, Any]]
    per_checkpoint_metrics: list[dict[str, Any]]
    validation_note: str


def train_and_evaluate_forecasts(
    cal_beliefs: dict[int, BeliefState],
    cal_truth_df: pd.DataFrame,
    blind_beliefs: dict[str, dict[int, BeliefState]],
    terrain_arrays: dict[str, np.ndarray],
    seed: int = 42,
) -> ForecastBundle:
    """Run LOCO validation on CAL01 with inner-OOF isotonic calibration, then predict blind scenarios."""
    burnable = terrain_arrays["burnable"].ravel()
    steps = sorted(cal_beliefs.keys())

    # Build CA rollouts & feature matrices per CAL01 checkpoint
    ca_by_step: dict[int, dict[str, np.ndarray]] = {}
    X_by_step: dict[int, np.ndarray] = {}
    y_by_step: dict[int, dict[str, np.ndarray]] = {}

    cal_truth = cal_truth_df.copy()
    cal_truth["cell_idx"] = cal_truth["cell_id"].astype(str).str.lstrip("C").astype(int)

    for s in steps:
        ca_by_step[s] = run_ca_monte_carlo(cal_beliefs[s], terrain_arrays, n_rollouts=24, horizon_steps=6, seed=seed + s)
        X_by_step[s] = build_feature_matrix(cal_beliefs[s], ca_by_step[s], terrain_arrays)
        sub = cal_truth[cal_truth["cutoff_step"] == s].sort_values("cell_idx")
        y_by_step[s] = {t: sub[t].to_numpy(dtype=int) for t in TARGETS}

    cal01_oof: dict[int, dict[str, np.ndarray]] = {}
    per_cp_metrics: list[dict[str, Any]] = []

    # Leave-one-checkpoint-out (LOCO) validation
    for held_step in steps:
        train_steps = [s for s in steps if s != held_step]
        preds_held: dict[str, np.ndarray] = {}

        for target in TARGETS:
            # Inner out-of-fold predictions across train_steps for isotonic calibration (no held-out leakage!)
            inner_raw_list = []
            inner_y_list = []
            for inner_val in train_steps:
                inner_tr = [s for s in train_steps if s != inner_val]
                X_itr = np.vstack([X_by_step[s] for s in inner_tr])
                y_itr = np.concatenate([y_by_step[s][target] for s in inner_tr])
                X_iv = X_by_step[inner_val]
                y_iv = y_by_step[inner_val][target]

                if len(np.unique(y_itr)) < 2:
                    raw_iv = ca_by_step[inner_val][target]
                else:
                    clf_in = _make_gbdt(seed=seed + held_step + inner_val)
                    clf_in.fit(X_itr, y_itr)
                    raw_iv = _blend_with_ca(target, clf_in.predict_proba(X_iv)[:, 1], ca_by_step[inner_val][target])
                inner_raw_list.append(raw_iv)
                inner_y_list.append(y_iv)

            iso = _fit_isotonic_safe(np.concatenate(inner_raw_list), np.concatenate(inner_y_list))

            # Fit final fold model on all train_steps
            X_tr = np.vstack([X_by_step[s] for s in train_steps])
            y_tr = np.concatenate([y_by_step[s][target] for s in train_steps])
            X_te = X_by_step[held_step]
            if len(np.unique(y_tr)) < 2:
                raw_te = ca_by_step[held_step][target]
            else:
                clf = _make_gbdt(seed=seed + held_step)
                clf.fit(X_tr, y_tr)
                raw_te = _blend_with_ca(target, clf.predict_proba(X_te)[:, 1], ca_by_step[held_step][target])

            cal_te = iso.predict(raw_te) if iso is not None else raw_te
            preds_held[target] = np.clip(cal_te, 0.0, 1.0)

        preds_held = enforce_constraints(preds_held, burnable)
        cal01_oof[held_step] = preds_held

        cp_m = compute_metrics(y_by_step[held_step], preds_held, burnable)
        per_cp_metrics.append(
            {
                "cutoff_step": held_step,
                "metrics": {t: {"brier": cp_m[t]["brier"], "auc": cp_m[t]["auc"], "log_loss": cp_m[t]["log_loss"]} for t in TARGETS},
            }
        )

    # Aggregate strictly out-of-fold CAL01 metrics
    y_all = {t: np.concatenate([y_by_step[s][t] for s in steps]) for t in TARGETS}
    p_hyb_all = {t: np.concatenate([cal01_oof[s][t] for s in steps]) for t in TARGETS}
    p_ca_all = {t: np.concatenate([ca_by_step[s][t] for s in steps]) for t in TARGETS}
    p_bel_all = {
        "burning_now": np.concatenate([cal_beliefs[s].p_burning for s in steps]),
        "affected_now": np.concatenate([cal_beliefs[s].p_affected for s in steps]),
        # Belief-only has no spread model: use current burning/affected as naive persistence baseline
        "new_affected_3": np.concatenate([np.zeros(NUM_CELLS) for _ in steps]),
        "new_affected_6": np.concatenate([np.zeros(NUM_CELLS) for _ in steps]),
    }
    burn_all = np.tile(burnable, len(steps))

    metrics_hybrid = compute_metrics(y_all, p_hyb_all, burn_all)
    metrics_ca = compute_metrics(y_all, p_ca_all, burn_all)
    metrics_bel = compute_metrics(y_all, p_bel_all, burn_all)

    # Fit full models on all CAL01 checkpoints for BLIND01 / BLIND02 (never used on CAL01!)
    full_models: dict[str, tuple[HistGradientBoostingClassifier | None, IsotonicRegression | None]] = {}
    for target in TARGETS:
        # Use LOCO OOF raw predictions to fit final isotonic calibrator (never in-sample)
        X_full = np.vstack([X_by_step[s] for s in steps])
        y_full = np.concatenate([y_by_step[s][target] for s in steps])
        oof_raw_full = np.concatenate([cal01_oof[s][target] for s in steps])
        iso_full = _fit_isotonic_safe(oof_raw_full, y_full)
        if len(np.unique(y_full)) < 2:
            clf_full = None
        else:
            clf_full = _make_gbdt(seed=seed + 999)
            clf_full.fit(X_full, y_full)
        full_models[target] = (clf_full, iso_full)

    blind_preds: dict[str, dict[int, dict[str, np.ndarray]]] = {}
    for scen, bmap in blind_beliefs.items():
        blind_preds[scen] = {}
        for s in sorted(bmap.keys()):
            ca_s = run_ca_monte_carlo(bmap[s], terrain_arrays, n_rollouts=24, horizon_steps=6, seed=seed + 500 + s)
            X_s = build_feature_matrix(bmap[s], ca_s, terrain_arrays)
            p_s: dict[str, np.ndarray] = {}
            for target in TARGETS:
                clf_f, iso_f = full_models[target]
                if clf_f is None:
                    raw = ca_s[target]
                else:
                    raw = _blend_with_ca(target, clf_f.predict_proba(X_s)[:, 1], ca_s[target])
                p_s[target] = np.clip(iso_f.predict(raw) if iso_f is not None else raw, 0.0, 1.0)
            blind_preds[scen][s] = enforce_constraints(p_s, burnable)

    return ForecastBundle(
        cal01_oof_predictions=cal01_oof,
        blind_predictions=blind_preds,
        metrics_hybrid=metrics_hybrid,
        metrics_ca_only=metrics_ca,
        metrics_belief_only=metrics_bel,
        per_checkpoint_metrics=per_cp_metrics,
        validation_note=(
            "All 5 checkpoints (steps 18, 30, 42, 54, 66) come from a single fire (CAL01). "
            "Leave-one-checkpoint-out CV prevents same-step leakage and fits isotonic calibration "
            "strictly on inner out-of-fold predictions, but scores are optimistic for unseen fires."
        ),
    )
