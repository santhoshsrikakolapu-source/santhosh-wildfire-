"""Milestone 1: Data cleaning & data-quality report.

Unifies units:
- thermal_unit: pct -> fraction (divide by 100)
- wind_speed_unit: km/h -> m/s (divide by 3.6)
- elevation_unit: ft -> m (multiply by 0.3048)

Also:
- Replaces -999 sentinel values with NaN
- Normalizes wind directions to [0, 360) via modulo 360
- Removes duplicate cell rows in terrain and duplicate packets in thermal/weather
- Records every single fix in a structured data-quality report
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

import numpy as np
import pandas as pd

from src.config import CORE_REF_DIR, DATA_DIR, is_synthetic_data


@dataclass
class CleanBundle:
    terrain: pd.DataFrame
    weather_packets: pd.DataFrame
    thermal_packets: pd.DataFrame
    calibration_truth: pd.DataFrame
    checkpoints: pd.DataFrame
    sensor_sources: pd.DataFrame
    scenario_catalog: pd.DataFrame
    resources: pd.DataFrame
    historical_transitions: pd.DataFrame
    weather_reference_raw: pd.DataFrame
    report: dict[str, Any] = field(default_factory=dict)


def _replace_sentinel(df: pd.DataFrame, cols: list[str]) -> tuple[pd.DataFrame, int]:
    total = 0
    out = df.copy()
    for col in cols:
        if col in out.columns:
            num = pd.to_numeric(out[col], errors="coerce")
            mask = num == -999
            total += int(mask.sum())
            out[col] = num.mask(mask, np.nan)
    return out, total


def clean_terrain(df: pd.DataFrame) -> tuple[pd.DataFrame, dict[str, Any]]:
    raw_rows = len(df)
    out = df.copy()
    fixes: dict[str, Any] = {"raw_rows": raw_rows}

    # Replace -999 sentinels
    out, sent_count = _replace_sentinel(out, ["elevation", "slope_deg", "fuel_load", "moisture"])
    fixes["sentinels_replaced"] = sent_count

    # Elevation ft -> m
    ft_converted = 0
    if "elevation_unit" in out.columns:
        ft_mask = out["elevation_unit"].astype(str).str.lower().isin(["ft", "feet"])
        ft_converted = int(ft_mask.sum())
        out["elevation_m"] = np.where(ft_mask, out["elevation"] * 0.3048, out["elevation"])
        out["elevation_unit"] = "m"
    else:
        out["elevation_m"] = out["elevation"]
    fixes["elevation_ft_to_m"] = ft_converted

    # Remove duplicate cells
    dups = int(out.duplicated(subset=["cell_id"], keep="first").sum())
    out = out.drop_duplicates(subset=["cell_id"], keep="first").copy()
    fixes["duplicate_cells_removed"] = dups

    # Impute rare NaN in static terrain with median of burnable cells (static physics prior, not time-leaking)
    imputed_terrain = 0
    for col in ["slope_deg", "fuel_load", "moisture", "elevation_m"]:
        if col in out.columns:
            n_na = int(out[col].isna().sum())
            if n_na > 0:
                med = float(out.loc[out["burnable"] == 1, col].median()) if "burnable" in out.columns else float(out[col].median())
                out[col] = out[col].fillna(med)
                imputed_terrain += n_na
    fixes["static_nans_imputed"] = imputed_terrain

    out["cell_idx"] = out["cell_id"].astype(str).str.lstrip("C").astype(int)
    out = out.sort_values("cell_idx").reset_index(drop=True)
    fixes["clean_rows"] = len(out)
    return out, fixes


def clean_thermal_packets(df: pd.DataFrame) -> tuple[pd.DataFrame, dict[str, Any]]:
    raw_rows = len(df)
    out = df.copy()
    fixes: dict[str, Any] = {"raw_rows": raw_rows}

    # Replace -999 BEFORE unit conversion so -999 doesn't become -9.99
    out, sent_count = _replace_sentinel(out, ["thermal_value", "quality_hint"])
    fixes["sentinels_replaced"] = sent_count

    # Convert pct -> fraction
    pct_converted = 0
    if "thermal_unit" in out.columns:
        pct_mask = out["thermal_unit"].astype(str).str.lower().isin(["pct", "percent", "%"])
        pct_converted = int(pct_mask.sum())
        out["thermal_fraction"] = np.where(pct_mask, out["thermal_value"] / 100.0, out["thermal_value"])
        out["thermal_unit"] = "fraction"
    else:
        out["thermal_fraction"] = out["thermal_value"]
    fixes["thermal_pct_to_fraction"] = pct_converted

    # Do NOT impute missing thermal_fraction here! Imputation happens strictly AFTER the packet gate.
    fixes["missing_thermal_deferred_to_gate"] = int(out["thermal_fraction"].isna().sum())

    # Clip physically plausible range only for non-NaN values, preserving NaN
    out["thermal_fraction"] = out["thermal_fraction"].clip(lower=0.0, upper=1.0)
    out["quality_hint"] = out["quality_hint"].fillna(0.5).clip(0.0, 1.0)

    # Remove duplicate packets
    dedup_cols = ["packet_id"] if "packet_id" in out.columns else ["scenario_id", "source_id", "cell_id", "event_step", "available_step"]
    dups = int(out.duplicated(subset=dedup_cols, keep="first").sum())
    out = out.drop_duplicates(subset=dedup_cols, keep="first").copy()
    fixes["duplicate_packets_removed"] = dups

    out["event_step"] = out["event_step"].astype(int)
    out["available_step"] = out["available_step"].astype(int)
    out["cell_idx"] = out["cell_id"].astype(str).str.lstrip("C").astype(int)
    out["latency_steps"] = (out["available_step"] - out["event_step"]).clip(lower=0)
    out = out.sort_values(["scenario_id", "available_step", "event_step", "cell_idx"]).reset_index(drop=True)
    fixes["clean_rows"] = len(out)
    return out, fixes


def clean_weather_packets(df: pd.DataFrame) -> tuple[pd.DataFrame, dict[str, Any]]:
    raw_rows = len(df)
    out = df.copy()
    fixes: dict[str, Any] = {"raw_rows": raw_rows}

    out, sent_count = _replace_sentinel(out, ["wind_speed", "wind_dir_deg", "temp_c", "rel_humidity_pct"])
    fixes["sentinels_replaced"] = sent_count

    # Convert km/h -> m/s
    kmh_converted = 0
    if "wind_speed_unit" in out.columns:
        kmh_mask = out["wind_speed_unit"].astype(str).str.lower().isin(["km/h", "kmh", "kph"])
        kmh_converted = int(kmh_mask.sum())
        out["wind_speed_ms"] = np.where(kmh_mask, out["wind_speed"] / 3.6, out["wind_speed"])
        out["wind_speed_unit"] = "m/s"
    else:
        out["wind_speed_ms"] = out["wind_speed"]
    fixes["wind_kmh_to_ms"] = kmh_converted

    # Fix wind direction modulo 360
    bad_dir_mask = out["wind_dir_deg"].notna() & ((out["wind_dir_deg"] < 0.0) | (out["wind_dir_deg"] >= 360.0))
    fixes["wind_dir_wrapped_mod360"] = int(bad_dir_mask.sum())
    out["wind_dir_deg"] = np.where(out["wind_dir_deg"].notna(), out["wind_dir_deg"] % 360.0, np.nan)

    # Dedup packets
    dedup_cols = ["scenario_id", "source_id", "event_step", "available_step"]
    dups = int(out.duplicated(subset=dedup_cols, keep="first").sum())
    out = out.drop_duplicates(subset=dedup_cols, keep="first").copy()
    fixes["duplicate_packets_removed"] = dups

    out["event_step"] = out["event_step"].astype(int)
    out["available_step"] = out["available_step"].astype(int)
    out["latency_steps"] = (out["available_step"] - out["event_step"]).clip(lower=0)
    out = out.sort_values(["scenario_id", "available_step", "event_step"]).reset_index(drop=True)
    fixes["clean_rows"] = len(out)
    return out, fixes


def load_and_clean_all() -> CleanBundle:
    terrain_raw = pd.read_csv(CORE_REF_DIR / "terrain.csv")
    weather_raw = pd.read_csv(DATA_DIR / "weather_packets.csv")
    thermal_raw = pd.read_csv(DATA_DIR / "thermal_packets.csv")
    cal_truth = pd.read_csv(DATA_DIR / "calibration_truth.csv")
    checkpoints = pd.read_csv(DATA_DIR / "checkpoints.csv")
    sensor_sources = pd.read_csv(DATA_DIR / "sensor_sources.csv")
    scenario_catalog = pd.read_csv(DATA_DIR / "scenario_catalog.csv")
    resources = pd.read_csv(CORE_REF_DIR / "resources.csv")
    hist_trans = pd.read_csv(CORE_REF_DIR / "historical_transitions.csv")
    weather_ref_raw = pd.read_csv(CORE_REF_DIR / "weather.csv")

    terrain, terrain_fix = clean_terrain(terrain_raw)
    thermal, thermal_fix = clean_thermal_packets(thermal_raw)
    weather, weather_fix = clean_weather_packets(weather_raw)

    # Quick table summaries for Data Quality page
    report = {
        "is_synthetic": is_synthetic_data(),
        "data_label": "SYNTHETIC" if is_synthetic_data() else "REAL",
        "files_loaded": [
            {"file": "core_reference/terrain.csv", "rows": terrain_fix["clean_rows"], "columns": list(terrain_raw.columns)},
            {"file": "thermal_packets.csv", "rows": thermal_fix["clean_rows"], "columns": list(thermal_raw.columns)},
            {"file": "weather_packets.csv", "rows": weather_fix["clean_rows"], "columns": list(weather_raw.columns)},
            {"file": "calibration_truth.csv", "rows": len(cal_truth), "columns": list(cal_truth.columns)},
            {"file": "checkpoints.csv", "rows": len(checkpoints), "columns": list(checkpoints.columns)},
            {"file": "sensor_sources.csv", "rows": len(sensor_sources), "columns": list(sensor_sources.columns)},
            {"file": "scenario_catalog.csv", "rows": len(scenario_catalog), "columns": list(scenario_catalog.columns)},
            {"file": "core_reference/resources.csv", "rows": len(resources), "columns": list(resources.columns)},
            {"file": "core_reference/historical_transitions.csv", "rows": len(hist_trans), "columns": list(hist_trans.columns)},
            {"file": "core_reference/weather.csv", "rows": len(weather_ref_raw), "columns": list(weather_ref_raw.columns)},
        ],
        "fixes": {
            "terrain": terrain_fix,
            "thermal_packets": thermal_fix,
            "weather_packets": weather_fix,
        },
        "totals": {
            "sentinels_replaced": (
                terrain_fix["sentinels_replaced"]
                + thermal_fix["sentinels_replaced"]
                + weather_fix["sentinels_replaced"]
            ),
            "unit_conversions": (
                terrain_fix["elevation_ft_to_m"]
                + thermal_fix["thermal_pct_to_fraction"]
                + weather_fix["wind_kmh_to_ms"]
            ),
            "wind_dir_wrapped": weather_fix["wind_dir_wrapped_mod360"],
            "duplicates_removed": (
                terrain_fix["duplicate_cells_removed"]
                + thermal_fix["duplicate_packets_removed"]
                + weather_fix["duplicate_packets_removed"]
            ),
            "deferred_missing_thermal": thermal_fix["missing_thermal_deferred_to_gate"],
        },
        "notes": [
            "Missing thermal values (-999 -> NaN) are intentionally NOT imputed during cleaning; they are imputed strictly AFTER the packet gate (available_step <= t) to prevent temporal leakage.",
            "All wind directions are normalized to [0, 360) via modulo 360.",
            "All elevations converted to metres (m), wind speeds to m/s, and thermal values to [0, 1] fraction.",
        ],
    }

    return CleanBundle(
        terrain=terrain,
        weather_packets=weather,
        thermal_packets=thermal,
        calibration_truth=cal_truth,
        checkpoints=checkpoints,
        sensor_sources=sensor_sources,
        scenario_catalog=scenario_catalog,
        resources=resources,
        historical_transitions=hist_trans,
        weather_reference_raw=weather_ref_raw,
        report=report,
    )
