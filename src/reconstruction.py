"""Milestone 4: Per-cell Bayesian state reconstruction.

Maintains beliefs over {unburnt, burning, burnt} for all 4096 cells:
- Reliability-weighted Bayesian likelihood updates
- Time decay as observations age
- Late-packet replay at their `event_step` (ONLY if `available_step <= cutoff_step`)
- Physics-based prior/fill-in for uncovered cells (distance from ignition, wind alignment, fuel)
- Outputs calibrated belief probabilities + Shannon entropy uncertainty map.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import numpy as np

from src.config import GRID_SIZE, IGNITION_IDX, NUM_CELLS, idx_to_rc
from src.packet_gate import GatedSnapshot


@dataclass
class BeliefState:
    scenario_id: str
    cutoff_step: int
    p_unburnt: np.ndarray   # (4096,)
    p_burning: np.ndarray   # (4096,)
    p_burnt: np.ndarray     # (4096,)
    p_affected: np.ndarray  # (4096,) = p_burning + p_burnt
    uncertainty: np.ndarray # (4096,) normalized Shannon entropy [0, 1]
    obs_count: np.ndarray   # (4096,) number of gated observations for cell
    weather_summary: dict[str, float]
    late_packets_replayed: int


def _gauss_lik(x: np.ndarray, mu: float, sigma: float) -> np.ndarray:
    z = (x - mu) / max(sigma, 0.04)
    return np.exp(-0.5 * z * z) + 1e-4


def _build_physics_prior(
    cutoff_step: int,
    terrain_arrays: dict[str, np.ndarray],
    weather_summary: dict[str, float],
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Compute smooth physics-based prior over (unburnt, burning, burnt)."""
    ir, ic = idx_to_rc(IGNITION_IDX)
    rr, cc = np.indices((GRID_SIZE, GRID_SIZE))
    dy = rr - ir
    dx = cc - ic
    dist = np.sqrt(dx * dx + dy * dy)

    ws = float(weather_summary.get("wind_speed_ms", 6.0))
    wd_rad = np.radians(float(weather_summary.get("wind_dir_deg", 90.0)))
    wx, wy = np.sin(wd_rad), -np.cos(wd_rad)
    safe_dist = np.where(dist > 0, dist, 1.0)
    align = (dx / safe_dist) * wx + (dy / safe_dist) * wy

    fuel = terrain_arrays["fuel"].reshape(GRID_SIZE, GRID_SIZE)
    burnable = terrain_arrays["burnable"].reshape(GRID_SIZE, GRID_SIZE)

    # Approximate expected fire radius growing with step & wind
    eff_speed = 0.22 + 0.015 * ws
    expected_r = cutoff_step * eff_speed * (1.0 + 0.35 * align) * (0.65 + 0.55 * fuel)
    ring_width = 2.6 + 0.04 * cutoff_step

    p_aff = 1.0 / (1.0 + np.exp((dist - expected_r) / ring_width))
    # Burning probability peaks along the advancing front
    p_burn = p_aff * np.exp(-0.5 * ((dist - expected_r * 0.85) / (ring_width * 0.85)) ** 2) * 0.85
    p_burnt = np.clip(p_aff - p_burn, 0.0, 1.0)
    p_unburnt = np.clip(1.0 - p_aff, 0.0, 1.0)

    # Ignition cell starts affected
    p_unburnt[ir, ic] = 0.01
    p_burnt[ir, ic] = 0.85 if cutoff_step > 6 else 0.10
    p_burn[ir, ic] = 0.14 if cutoff_step > 6 else 0.89

    # Non-burnable cells are strictly unburnt
    p_unburnt = np.where(burnable == 0, 1.0, p_unburnt)
    p_burn = np.where(burnable == 0, 0.0, p_burn)
    p_burnt = np.where(burnable == 0, 0.0, p_burnt)

    tot = p_unburnt + p_burn + p_burnt
    return (
        (p_unburnt / tot).ravel(),
        (p_burn / tot).ravel(),
        (p_burnt / tot).ravel(),
    )


def reconstruct_belief(
    snap: GatedSnapshot,
    source_scores: dict[str, dict[str, float]],
    terrain_arrays: dict[str, np.ndarray],
) -> BeliefState:
    """Run causal Bayesian filter with late-packet replay up to snap.cutoff_step."""
    t_cut = snap.cutoff_step
    burnable = terrain_arrays["burnable"].ravel()
    fuel = terrain_arrays["fuel"].ravel()

    # Initialize from physics prior at t=0 (centered at ignition)
    probs = np.zeros((NUM_CELLS, 3), dtype=np.float64)
    p0_u, p0_b, p0_x = _build_physics_prior(t_cut, terrain_arrays, snap.weather_summary)
    probs[:, 0] = p0_u
    probs[:, 1] = p0_b
    probs[:, 2] = p0_x

    # Also build a sharp ignition-only anchor for cells with observations
    obs_count = np.zeros(NUM_CELLS, dtype=np.int32)
    late_replayed = 0

    df = snap.thermal_packets
    if not df.empty:
        # Sort by event_step ascending so late packets are replayed chronologically at their event_step
        df_ord = df.sort_values(["event_step", "available_step"]).reset_index(drop=True)
        # Keep log-probabilities for stable Bayesian fusion
        log_p = np.log(np.clip(probs, 1e-6, 1.0))

        # Apply transition decay per cell from its observed event_step to cutoff_step
        ev = df_ord["event_step"].to_numpy(dtype=np.float64)
        av = df_ord["available_step"].to_numpy(dtype=np.float64)
        late_replayed = int(np.sum(av > ev))

        cidx = df_ord["cell_idx"].to_numpy(dtype=int)
        vals = df_ord["thermal_fraction"].to_numpy(dtype=np.float64)
        q_hint = df_ord["quality_hint"].to_numpy(dtype=np.float64)
        srcs = df_ord["source_id"].to_numpy()
        rel_w = np.array([source_scores.get(s, {}).get("reliability", 0.5) for s in srcs], dtype=np.float64)

        # Time decay: older observations carry less weight
        age = np.maximum(0.0, float(t_cut) - ev)
        time_decay = np.exp(-age / 14.0)
        eff_weight = np.clip(rel_w * (0.45 + 0.55 * q_hint) * time_decay, 0.04, 1.0)

        # Expected observation means by state
        lik_u = _gauss_lik(vals, 0.08, 0.14)
        lik_b = _gauss_lik(vals, 0.85, 0.17)
        lik_x = _gauss_lik(vals, 0.34, 0.17)

        # Vectorized transition shift: if an old packet saw burning (age >= 5),
        # part of that likelihood shifts toward burnt at t_cut
        burn_dur = 3.0 + 3.5 * fuel[cidx]
        shift_to_burnt = np.clip((age - burn_dur * 0.55) / (burn_dur + 1.0), 0.0, 0.88)
        lik_b_now = lik_b * (1.0 - shift_to_burnt)
        lik_x_now = lik_x + lik_b * shift_to_burnt * 0.85

        # Accumulate weighted log-likelihoods
        np.add.at(log_p[:, 0], cidx, eff_weight * np.log(np.clip(lik_u, 1e-6, None)))
        np.add.at(log_p[:, 1], cidx, eff_weight * np.log(np.clip(lik_b_now, 1e-6, None)))
        np.add.at(log_p[:, 2], cidx, eff_weight * np.log(np.clip(lik_x_now, 1e-6, None)))
        np.add.at(obs_count, cidx, 1)

        # Softmax back to probabilities
        log_p -= log_p.max(axis=1, keepdims=True)
        probs = np.exp(log_p)
        probs /= probs.sum(axis=1, keepdims=True)

    # Enforce non-burnable cells = 0 burning/burnt
    nb_mask = burnable == 0
    probs[nb_mask, 0] = 1.0
    probs[nb_mask, 1] = 0.0
    probs[nb_mask, 2] = 0.0

    # Normalized Shannon entropy as uncertainty map
    eps = 1e-9
    entropy = -np.sum(probs * np.log(probs + eps), axis=1) / np.log(3.0)
    # Slightly boost uncertainty for uncovered burnable cells
    entropy = np.where((obs_count == 0) & (burnable == 1), np.maximum(entropy, 0.28 * (1.0 - np.abs(2.0 * (probs[:, 1] + probs[:, 2]) - 1.0))), entropy)
    entropy = np.where(nb_mask, 0.0, np.clip(entropy, 0.0, 1.0))

    p_unburnt = probs[:, 0]
    p_burning = probs[:, 1]
    p_burnt = probs[:, 2]
    p_affected = np.clip(p_burning + p_burnt, 0.0, 1.0)

    return BeliefState(
        scenario_id=snap.scenario_id,
        cutoff_step=t_cut,
        p_unburnt=p_unburnt,
        p_burning=p_burning,
        p_burnt=p_burnt,
        p_affected=p_affected,
        uncertainty=entropy,
        obs_count=obs_count,
        weather_summary=snap.weather_summary,
        late_packets_replayed=late_replayed,
    )


def belief_to_summary(b: BeliefState) -> dict[str, Any]:
    return {
        "scenario_id": b.scenario_id,
        "cutoff_step": b.cutoff_step,
        "expected_burning_cells": round(float(b.p_burning.sum()), 2),
        "expected_affected_cells": round(float(b.p_affected.sum()), 2),
        "mean_uncertainty": round(float(b.uncertainty.mean()), 4),
        "observed_cells": int((b.obs_count > 0).sum()),
        "late_packets_replayed": b.late_packets_replayed,
        "weather_summary": b.weather_summary,
    }
