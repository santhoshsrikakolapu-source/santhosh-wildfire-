"""Milestone 2: Strict packet gate & temporal leakage protection.

This module is the ONLY authorized route from raw/cleaned packets to any
downstream model (reliability scoring, Bayesian filter, forecast, containment).

Guarantees:
1. At cutoff step t, ONLY packets with available_step <= t are returned.
2. Missing thermal values are imputed strictly AFTER filtering by available_step <= t.
3. Checks whether core_reference/weather.csv contains future steps relative to checkpoints.
   If it does, marks it UNSAFE for forecasting and forbids its use in prediction.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import numpy as np
import pandas as pd


@dataclass(frozen=True)
class GatedSnapshot:
    scenario_id: str
    cutoff_step: int
    thermal_packets: pd.DataFrame
    weather_packets: pd.DataFrame
    weather_summary: dict[str, float]
    imputed_thermal_count: int
    imputed_weather_count: int


def audit_reference_weather(weather_ref_df: pd.DataFrame, max_checkpoint_step: int = 66) -> dict[str, Any]:
    """Check whether core_reference/weather.csv contains future values."""
    if weather_ref_df.empty or "step" not in weather_ref_df.columns:
        return {"has_future_values": False, "safe_for_forecasting": True, "max_step": None}

    max_step = int(weather_ref_df["step"].max())
    min_step = int(weather_ref_df["step"].min())
    has_future = max_step > 18  # Any step beyond earliest checkpoint (18) is future at t=18
    return {
        "file": "core_reference/weather.csv",
        "min_step": min_step,
        "max_step": max_step,
        "earliest_checkpoint": 18,
        "latest_checkpoint": max_checkpoint_step,
        "has_future_values": has_future,
        "safe_for_forecasting": not has_future,
        "policy": (
            "BLOCKED for forecasting: contains future timesteps beyond earliest checkpoint. "
            "Forecasting uses ONLY gated weather_packets (available_step <= t)."
            if has_future
            else "Allowed (no future timesteps detected)."
        ),
    }


def _impute_thermal_post_gate(df: pd.DataFrame) -> tuple[pd.DataFrame, int]:
    """Impute missing thermal_fraction using ONLY rows already past the gate."""
    out = df.copy()
    na_mask = out["thermal_fraction"].isna()
    na_count = int(na_mask.sum())
    if na_count == 0:
        return out, 0

    out["thermal_was_imputed"] = na_mask.astype(int)
    # Use same-source median within gated window, falling back to global gated median, then 0.15
    global_med = float(out["thermal_fraction"].median()) if out["thermal_fraction"].notna().any() else 0.15
    src_meds = out.groupby("source_id")["thermal_fraction"].median().to_dict()
    for idx in out.index[na_mask]:
        src = out.at[idx, "source_id"]
        fill = src_meds.get(src, np.nan)
        if pd.isna(fill):
            fill = global_med
        out.at[idx, "thermal_fraction"] = float(np.clip(fill, 0.0, 1.0))
    return out, na_count


def _impute_and_summarize_weather(df: pd.DataFrame) -> tuple[pd.DataFrame, dict[str, float], int]:
    """Impute missing weather fields post-gate and compute current wind/RH summary."""
    out = df.copy()
    na_count = 0
    defaults = {
        "wind_speed_ms": 6.0,
        "wind_dir_deg": 90.0,
        "temp_c": 30.0,
        "rel_humidity_pct": 25.0,
    }
    for col, fallback in defaults.items():
        if col in out.columns:
            n_na = int(out[col].isna().sum())
            na_count += n_na
            med = float(out[col].median()) if out[col].notna().any() else fallback
            out[col] = out[col].fillna(med)

    if out.empty:
        return out, defaults, na_count

    # Recency-weighted summary using latest arrived event_steps
    max_ev = float(out["event_step"].max())
    age = np.maximum(0.0, max_ev - out["event_step"].to_numpy(dtype=float))
    weights = np.exp(-age / 6.0)
    wsum = float(weights.sum()) or 1.0

    # Circular mean for wind direction
    rad = np.radians(out["wind_dir_deg"].to_numpy(dtype=float))
    sin_m = float(np.sum(weights * np.sin(rad)) / wsum)
    cos_m = float(np.sum(weights * np.cos(rad)) / wsum)
    wind_dir = float(np.degrees(np.arctan2(sin_m, cos_m)) % 360.0)

    summary = {
        "wind_speed_ms": round(float(np.sum(weights * out["wind_speed_ms"].to_numpy(dtype=float)) / wsum), 3),
        "wind_dir_deg": round(wind_dir, 2),
        "temp_c": round(float(np.sum(weights * out["temp_c"].to_numpy(dtype=float)) / wsum), 2),
        "rel_humidity_pct": round(float(np.sum(weights * out["rel_humidity_pct"].to_numpy(dtype=float)) / wsum), 2),
    }
    return out, summary, na_count


def get_gated_snapshot(
    thermal_df: pd.DataFrame,
    weather_df: pd.DataFrame,
    scenario_id: str,
    cutoff_step: int,
) -> GatedSnapshot:
    """Return strictly causal packet snapshot: ONLY available_step <= cutoff_step."""
    t_gate = thermal_df[
        (thermal_df["scenario_id"] == scenario_id) & (thermal_df["available_step"] <= cutoff_step)
    ].copy()
    w_gate = weather_df[
        (weather_df["scenario_id"] == scenario_id) & (weather_df["available_step"] <= cutoff_step)
    ].copy()

    # Defense-in-depth assertion
    if not t_gate.empty:
        assert int(t_gate["available_step"].max()) <= cutoff_step, "Temporal leak in thermal gate!"
    if not w_gate.empty:
        assert int(w_gate["available_step"].max()) <= cutoff_step, "Temporal leak in weather gate!"

    t_imputed, t_na = _impute_thermal_post_gate(t_gate)
    w_imputed, w_summary, w_na = _impute_and_summarize_weather(w_gate)

    return GatedSnapshot(
        scenario_id=scenario_id,
        cutoff_step=int(cutoff_step),
        thermal_packets=t_imputed,
        weather_packets=w_imputed,
        weather_summary=w_summary,
        imputed_thermal_count=t_na,
        imputed_weather_count=w_na,
    )
