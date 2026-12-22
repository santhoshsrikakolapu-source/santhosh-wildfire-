"""Unit tests for FIRELINE: BLACKOUT pipeline invariants and leakage protection."""

from __future__ import annotations

import numpy as np
import pandas as pd

from src.cleaning import clean_terrain, clean_thermal_packets, clean_weather_packets, load_and_clean_all
from src.config import CHECKPOINT_STEPS, EXPORTS_DIR, NUM_CELLS
from src.forecast import enforce_constraints
from src.packet_gate import audit_reference_weather, get_gated_snapshot
from src.reconstruction import reconstruct_belief
from src.reliability import score_sources_at_step


def test_cleaning_unifies_units_and_sentinels():
    terrain_df = pd.DataFrame(
        [
            {"cell_id": "C0000", "row": 0, "col": 0, "elevation": 1000.0, "elevation_unit": "ft", "slope_deg": -999.0, "fuel_load": 0.6, "moisture": 0.2, "burnable": 1},
            {"cell_id": "C0000", "row": 0, "col": 0, "elevation": 1000.0, "elevation_unit": "ft", "slope_deg": -999.0, "fuel_load": 0.6, "moisture": 0.2, "burnable": 1},
            {"cell_id": "C0001", "row": 0, "col": 1, "elevation": 300.0, "elevation_unit": "m", "slope_deg": 10.0, "fuel_load": 0.5, "moisture": 0.2, "burnable": 1},
        ]
    )
    cleaned, fix = clean_terrain(terrain_df)
    assert len(cleaned) == 2
    assert fix["duplicate_cells_removed"] == 1
    assert fix["elevation_ft_to_m"] == 2
    assert fix["sentinels_replaced"] == 2
    assert abs(cleaned.loc[0, "elevation_m"] - 304.8) < 0.01

    thermal_df = pd.DataFrame(
        [
            {"packet_id": "P1", "scenario_id": "CAL01", "source_id": "DRONE_A", "cell_id": "C0001", "event_step": 10, "available_step": 11, "thermal_value": 85.0, "thermal_unit": "pct", "quality_hint": 0.9},
            {"packet_id": "P1", "scenario_id": "CAL01", "source_id": "DRONE_A", "cell_id": "C0001", "event_step": 10, "available_step": 11, "thermal_value": 85.0, "thermal_unit": "pct", "quality_hint": 0.9},
            {"packet_id": "P2", "scenario_id": "CAL01", "source_id": "DRONE_A", "cell_id": "C0002", "event_step": 10, "available_step": 12, "thermal_value": -999.0, "thermal_unit": "fraction", "quality_hint": 0.8},
        ]
    )
    t_clean, t_fix = clean_thermal_packets(thermal_df)
    assert len(t_clean) == 2
    assert t_fix["duplicate_packets_removed"] == 1
    assert t_fix["thermal_pct_to_fraction"] == 2
    assert t_fix["missing_thermal_deferred_to_gate"] == 1
    assert abs(t_clean.loc[0, "thermal_fraction"] - 0.85) < 1e-6
    assert pd.isna(t_clean.loc[1, "thermal_fraction"])

    weather_df = pd.DataFrame(
        [
            {"scenario_id": "CAL01", "source_id": "SAT_A", "event_step": 10, "available_step": 12, "wind_speed": 36.0, "wind_speed_unit": "km/h", "wind_dir_deg": 400.0, "temp_c": 30.0, "rel_humidity_pct": 25.0},
            {"scenario_id": "CAL01", "source_id": "GROUND_A", "event_step": 10, "available_step": 10, "wind_speed": -999.0, "wind_speed_unit": "m/s", "wind_dir_deg": -20.0, "temp_c": 31.0, "rel_humidity_pct": 24.0},
        ]
    )
    w_clean, w_fix = clean_weather_packets(weather_df)
    assert w_fix["wind_kmh_to_ms"] == 1
    assert w_fix["wind_dir_wrapped_mod360"] == 2
    assert abs(w_clean.loc[w_clean["source_id"] == "SAT_A", "wind_speed_ms"].iloc[0] - 10.0) < 1e-6
    assert abs(w_clean.loc[w_clean["source_id"] == "SAT_A", "wind_dir_deg"].iloc[0] - 40.0) < 1e-6
    assert abs(w_clean.loc[w_clean["source_id"] == "GROUND_A", "wind_dir_deg"].iloc[0] - 340.0) < 1e-6


def test_packet_gate_blocks_future_corruption():
    """Milestone 2 anti-leakage proof: corrupt & add packets arriving AFTER t and prove inputs/beliefs do NOT change."""
    bundle = load_and_clean_all()
    cutoff = 30
    terrain_arrays = {
        "elev_m": bundle.terrain["elevation_m"].to_numpy(dtype=np.float64),
        "slope_deg": bundle.terrain["slope_deg"].to_numpy(dtype=np.float64),
        "fuel": bundle.terrain["fuel_load"].to_numpy(dtype=np.float64),
        "moisture": bundle.terrain["moisture"].to_numpy(dtype=np.float64),
        "burnable": bundle.terrain["burnable"].to_numpy(dtype=np.int8),
    }

    snap_orig = get_gated_snapshot(bundle.thermal_packets, bundle.weather_packets, "CAL01", cutoff)
    scores_orig = score_sources_at_step(snap_orig, terrain_arrays["burnable"], cal_snap=snap_orig, cal_truth_df=bundle.calibration_truth)
    belief_orig = reconstruct_belief(snap_orig, scores_orig, terrain_arrays)

    # Corrupt all packets arriving after cutoff AND add adversarial fake packets arriving at cutoff+1
    t_corrupt = bundle.thermal_packets.copy()
    t_corrupt.loc[t_corrupt["available_step"] > cutoff, "thermal_fraction"] = 1.0
    extra_t = pd.DataFrame(
        [
            {
                "packet_id": "ADV_1",
                "scenario_id": "CAL01",
                "source_id": "DRONE_A",
                "cell_id": "C0005",
                "event_step": 10,
                "available_step": cutoff + 1,
                "thermal_fraction": 0.99,
                "thermal_unit": "fraction",
                "quality_hint": 0.99,
                "cell_idx": 5,
                "latency_steps": 21,
            }
        ]
    )
    t_corrupt = pd.concat([t_corrupt, extra_t], ignore_index=True)

    w_corrupt = bundle.weather_packets.copy()
    w_corrupt.loc[w_corrupt["available_step"] > cutoff, "wind_speed_ms"] = 999.0

    snap_mod = get_gated_snapshot(t_corrupt, w_corrupt, "CAL01", cutoff)
    scores_mod = score_sources_at_step(snap_mod, terrain_arrays["burnable"], cal_snap=snap_mod, cal_truth_df=bundle.calibration_truth)
    belief_mod = reconstruct_belief(snap_mod, scores_mod, terrain_arrays)

    # Exact equality proving ZERO temporal leakage
    assert snap_orig.weather_summary == snap_mod.weather_summary
    assert len(snap_orig.thermal_packets) == len(snap_mod.thermal_packets)
    assert np.allclose(snap_orig.thermal_packets["thermal_fraction"].to_numpy(), snap_mod.thermal_packets["thermal_fraction"].to_numpy())
    assert scores_orig == scores_mod
    assert np.allclose(belief_orig.p_burning, belief_mod.p_burning)
    assert np.allclose(belief_orig.p_affected, belief_mod.p_affected)


def test_weather_reference_audit_flags_future():
    bundle = load_and_clean_all()
    audit = audit_reference_weather(bundle.weather_reference_raw, max_checkpoint_step=max(CHECKPOINT_STEPS))
    assert audit["has_future_values"] is True
    assert audit["safe_for_forecasting"] is False


def test_forecast_constraints():
    burnable = np.array([1, 0, 1, 1], dtype=np.int8)
    raw = {
        "burning_now": np.array([0.8, 0.9, 0.2, 0.1]),
        "affected_now": np.array([0.5, 0.9, 0.4, 0.05]),
        "new_affected_3": np.array([0.6, 0.7, 0.3, 0.2]),
        "new_affected_6": np.array([0.4, 0.8, 0.5, 0.1]),
    }
    out = enforce_constraints(raw, burnable)
    # Non-burnable index 1 must be 0
    for k in raw:
        assert out[k][1] == 0.0
    assert np.all(out["affected_now"] >= out["burning_now"])
    assert np.all(out["new_affected_6"] >= out["new_affected_3"])


def test_blind_exports_schema():
    for scen in ("BLIND01", "BLIND02"):
        p = EXPORTS_DIR / f"{scen}_predictions.csv"
        if p.exists():
            df = pd.read_csv(p)
            assert list(df.columns) == [
                "scenario_id",
                "cutoff_step",
                "cell_id",
                "burning_now",
                "affected_now",
                "new_affected_3",
                "new_affected_6",
            ]
            assert len(df) == len(CHECKPOINT_STEPS) * NUM_CELLS
            assert (df["affected_now"] >= df["burning_now"] - 1e-6).all()
            assert (df["new_affected_6"] >= df["new_affected_3"] - 1e-6).all()
