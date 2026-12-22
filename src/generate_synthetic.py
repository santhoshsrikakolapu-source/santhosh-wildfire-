"""Generate clearly labeled SYNTHETIC hackathon-format CSV files.

This script ONLY creates synthetic development data when real hackathon CSVs
are absent. Every dataset carries a SYNTHETIC label and writes
`data/SYNTHETIC_DATA.flag` so every page of the web app displays a banner.

Schema mirrors PROMPT.md:
- 64x64 grid, 100 m cells, 10-minute steps, C0000-C4095, ignition C2015.
- data/calibration_truth.csv
- data/checkpoints.csv
- data/thermal_packets.csv
- data/weather_packets.csv
- data/sensor_sources.csv
- data/scenario_catalog.csv
- data/core_reference/{terrain,weather,resources,historical_transitions}.csv
"""

from __future__ import annotations

import numpy as np
import pandas as pd

from src.config import (
    CELL_SIZE_M,
    CHECKPOINT_STEPS,
    CORE_REF_DIR,
    DATA_DIR,
    GRID_SIZE,
    IGNITION_CELL,
    IGNITION_IDX,
    NUM_CELLS,
    STEP_MINUTES,
    SYNTHETIC_MARKER,
    idx_to_cell_id,
    idx_to_rc,
)


def _neighbors_8(r: int, c: int):
    for dr in (-1, 0, 1):
        for dc in (-1, 0, 1):
            if dr == 0 and dc == 0:
                continue
            nr, nc = r + dr, c + dc
            if 0 <= nr < GRID_SIZE and 0 <= nc < GRID_SIZE:
                dist = np.sqrt(dr * dr + dc * dc)
                yield nr, nc, dr, dc, dist


def _generate_terrain(rng: np.random.Generator) -> tuple[pd.DataFrame, dict[str, np.ndarray]]:
    yy, xx = np.mgrid[0:GRID_SIZE, 0:GRID_SIZE]
    # Smooth ridge running SW-NE plus secondary hill
    elev_m = (
        420.0
        + 180.0 * np.exp(-(((xx - 44) ** 2 + (yy - 18) ** 2) / 260.0))
        + 130.0 * np.exp(-(((xx - 20) ** 2 + (yy - 42) ** 2) / 220.0))
        + 35.0 * np.sin(xx / 6.5) * np.cos(yy / 7.5)
    )
    gy, gx = np.gradient(elev_m, CELL_SIZE_M)
    slope_deg = np.degrees(np.arctan(np.sqrt(gx * gx + gy * gy)))

    # Fuel load (0..1) with natural patches
    fuel = np.clip(
        0.62
        + 0.22 * np.sin(xx / 5.0 + 0.7) * np.cos(yy / 5.5)
        + 0.12 * rng.normal(0, 1, size=(GRID_SIZE, GRID_SIZE)),
        0.15,
        1.0,
    )
    # Non-burnable river channel + rocky patch
    river_y = (32 + 7.0 * np.sin((xx - 12) / 9.0)).astype(int)
    burnable = np.ones((GRID_SIZE, GRID_SIZE), dtype=int)
    for x in range(GRID_SIZE):
        if 4 <= x <= 21 or 48 <= x <= 60:
            ry = river_y[0, x]
            for dy in (-1, 0):
                if 0 <= ry + dy < GRID_SIZE:
                    burnable[ry + dy, x] = 0
                    fuel[ry + dy, x] = 0.0
    # Small rocky ridge
    rock_mask = ((xx - 51) ** 2 + (yy - 50) ** 2) <= 9
    burnable[rock_mask] = 0
    fuel[rock_mask] = 0.0

    # Keep ignition cell burnable with decent fuel
    ir, ic = idx_to_rc(IGNITION_IDX)
    burnable[ir, ic] = 1
    fuel[ir, ic] = max(fuel[ir, ic], 0.85)

    # Moisture (0.08..0.45), wetter near river
    moisture = np.clip(
        0.18 + 0.08 * np.cos(yy / 8.0) + 0.04 * rng.normal(0, 1, size=(GRID_SIZE, GRID_SIZE)),
        0.08,
        0.48,
    )
    moisture[burnable == 0] = 0.90

    rows = []
    for idx in range(NUM_CELLS):
        r, c = idx_to_rc(idx)
        # Deliberately mix feet (ft) on ~20% of rows to test Milestone 1 cleaning
        if idx % 5 == 0:
            elev_val = round(float(elev_m[r, c] * 3.28084), 2)
            elev_unit = "ft"
        else:
            elev_val = round(float(elev_m[r, c]), 2)
            elev_unit = "m"
        # Inject a few -999 sentinels in slope/fuel
        slope_val = -999.0 if idx in (137, 912, 2744) else round(float(slope_deg[r, c]), 2)
        fuel_val = -999.0 if idx in (418, 1888) else round(float(fuel[r, c]), 3)
        rows.append(
            {
                "cell_id": idx_to_cell_id(idx),
                "row": r,
                "col": c,
                "elevation": elev_val,
                "elevation_unit": elev_unit,
                "slope_deg": slope_val,
                "fuel_load": fuel_val,
                "moisture": round(float(moisture[r, c]), 3),
                "burnable": int(burnable[r, c]),
                "land_cover": "water_rock" if burnable[r, c] == 0 else ("dense_forest" if fuel[r, c] > 0.72 else "shrub_grass"),
                "data_origin": "SYNTHETIC",
            }
        )

    # Deliberately inject 8 duplicate cell rows for Milestone 1 dedup verification
    for dup_idx in [10, 200, 512, 1024, 2015, 2500, 3000, 4090]:
        dup_row = dict(rows[dup_idx])
        rows.append(dup_row)

    terrain_df = pd.DataFrame(rows)
    arrays = {
        "elev_m": elev_m,
        "slope_deg": slope_deg,
        "fuel": fuel,
        "moisture": moisture,
        "burnable": burnable,
    }
    return terrain_df, arrays


def _generate_weather_truth(rng: np.random.Generator, total_steps: int = 80) -> dict[str, pd.DataFrame]:
    """Generate underlying true weather per scenario."""
    out = {}
    configs = {
        "CAL01": {"base_speed": 6.5, "base_dir": 55.0, "temp": 33.0, "rh": 24.0},
        "BLIND01": {"base_speed": 8.2, "base_dir": 115.0, "temp": 36.0, "rh": 19.0},
        "BLIND02": {"base_speed": 5.4, "base_dir": 310.0, "temp": 30.0, "rh": 29.0},
    }
    for scen, cfg in configs.items():
        rows = []
        speed = cfg["base_speed"]
        wdir = cfg["base_dir"]
        for t in range(total_steps + 1):
            # Gradual wind shift midway through
            if t == 36:
                wdir += 28.0 if scen != "BLIND02" else -35.0
            speed = float(np.clip(speed + rng.normal(0, 0.35), 2.5, 16.0))
            wdir = float((wdir + rng.normal(0, 4.0)) % 360.0)
            temp = float(np.clip(cfg["temp"] + 2.5 * np.sin(t / 14.0) + rng.normal(0, 0.4), 18.0, 45.0))
            rh = float(np.clip(cfg["rh"] - 4.0 * np.sin(t / 14.0) + rng.normal(0, 0.9), 8.0, 75.0))
            rows.append(
                {
                    "scenario_id": scen,
                    "step": t,
                    "wind_speed_ms": round(speed, 2),
                    "wind_dir_deg": round(wdir, 1),
                    "temp_c": round(temp, 1),
                    "rel_humidity_pct": round(rh, 1),
                    "data_origin": "SYNTHETIC",
                }
            )
        out[scen] = pd.DataFrame(rows)
    return out


def _simulate_ground_truth(
    terrain: dict[str, np.ndarray],
    weather_df: pd.DataFrame,
    rng: np.random.Generator,
    total_steps: int = 80,
) -> np.ndarray:
    """Run a realistic CA wildfire to produce ground-truth states (T+1, 64, 64).

    0 = unburnt, 1 = burning, 2 = burnt
    """
    burnable = terrain["burnable"]
    fuel = terrain["fuel"]
    moisture = terrain["moisture"]
    elev = terrain["elev_m"]

    states = np.zeros((total_steps + 1, GRID_SIZE, GRID_SIZE), dtype=np.int8)
    burn_age = np.zeros((GRID_SIZE, GRID_SIZE), dtype=np.int16)

    ir, ic = idx_to_rc(IGNITION_IDX)
    states[0, ir, ic] = 1
    burn_age[ir, ic] = 1
    # Small initial flare for immediate spread
    for nr, nc, _, _, _ in _neighbors_8(ir, ic):
        if burnable[nr, nc] == 1 and rng.random() < 0.35:
            states[0, nr, nc] = 1
            burn_age[nr, nc] = 1

    for t in range(1, total_steps + 1):
        prev = states[t - 1].copy()
        nxt = prev.copy()
        w = weather_df.iloc[t - 1]
        ws = float(w["wind_speed_ms"])
        wd_rad = np.radians(float(w["wind_dir_deg"]))
        # Direction wind is blowing TOWARD (unit vector in row/col coords)
        wx = np.sin(wd_rad)
        wy = -np.cos(wd_rad)
        rh = float(w["rel_humidity_pct"])

        burning_coords = np.argwhere(prev == 1)
        for r, c in burning_coords:
            burn_age[r, c] += 1
            # Cells burn out after ~4-6 steps depending on fuel
            burn_dur = 3 + int(round(3.5 * fuel[r, c]))
            if burn_age[r, c] > burn_dur:
                nxt[r, c] = 2

            for nr, nc, dr, dc, dist in _neighbors_8(int(r), int(c)):
                if prev[nr, nc] != 0 or burnable[nr, nc] == 0:
                    continue
                ux, uy = dc / dist, dr / dist
                wind_align = ux * wx + uy * wy  # -1..1
                wind_factor = np.exp(0.11 * ws * wind_align)
                dz = elev[nr, nc] - elev[r, c]
                slope_rad = np.arctan(dz / (dist * CELL_SIZE_M))
                slope_factor = np.exp(2.0 * max(-0.3, np.sin(slope_rad)))
                moist_factor = np.clip(1.25 - 1.7 * moisture[nr, nc] - 0.008 * rh, 0.15, 1.1)
                p_ign = 0.105 * fuel[nr, nc] * wind_factor * slope_factor * moist_factor / (dist ** 0.75)
                p_ign = float(np.clip(p_ign, 0.005, 0.72))
                if rng.random() < p_ign:
                    nxt[nr, nc] = 1
                    burn_age[nr, nc] = 1

        states[t] = nxt
    return states


def _build_packets(
    scen: str,
    states: np.ndarray,
    weather_true: pd.DataFrame,
    rng: np.random.Generator,
    max_step: int = 72,
) -> tuple[list[dict], list[dict]]:
    """Generate thermal_packets and weather_packets with realistic latency & noise."""
    thermal_rows: list[dict] = []
    weather_rows: list[dict] = []

    source_profiles = {
        "DRONE_A": {"cov": 0.42, "noise": 0.07, "bias": 0.00, "delay_range": (0, 2), "pct_prob": 0.15},
        "DRONE_B": {"cov": 0.30, "noise": 0.11, "bias": 0.02, "delay_range": (1, 5), "pct_prob": 0.30},
        "SAT_A":   {"cov": 0.60, "noise": 0.16, "bias": -0.02, "delay_range": (2, 7), "pct_prob": 0.40},
        "GROUND_A":{"cov": 0.14, "noise": 0.05, "bias": 0.00, "delay_range": (0, 1), "pct_prob": 0.10},
    }

    pkt_id = 1
    for t in range(0, max_step + 1, 2):
        active = np.argwhere(states[t] >= 1)
        # Also sample some nearby unburnt cells so sensors report clean negatives
        if len(active) > 0:
            r_min = max(0, int(active[:, 0].min()) - 4)
            r_max = min(GRID_SIZE - 1, int(active[:, 0].max()) + 4)
            c_min = max(0, int(active[:, 1].min()) - 4)
            c_max = min(GRID_SIZE - 1, int(active[:, 1].max()) + 4)
        else:
            r_min, r_max, c_min, c_max = 26, 36, 26, 36

        cand_rc = []
        for r in range(r_min, r_max + 1):
            for c in range(c_min, c_max + 1):
                cand_rc.append((r, c))

        for src, prof in source_profiles.items():
            # Occasional blackout window for DRONE_B
            if src == "DRONE_B" and 24 <= t <= 32:
                continue
            # Sample subset of cells around fire front
            sample_n = min(len(cand_rc), max(6, int(len(cand_rc) * prof["cov"] * 0.18)))
            if sample_n == 0:
                continue
            chosen = rng.choice(len(cand_rc), size=sample_n, replace=False)
            for ci in chosen:
                r, c = cand_rc[int(ci)]
                st = int(states[t, r, c])
                true_signal = 0.08 if st == 0 else (0.86 if st == 1 else 0.34)
                val = true_signal + prof["bias"] + rng.normal(0, prof["noise"])

                # Inject occasional spoof / outlier for GROUND_A at steps 40-48
                if src == "GROUND_A" and 40 <= t <= 48 and rng.random() < 0.35:
                    val = float(rng.uniform(0.85, 1.05)) if st == 0 else float(rng.uniform(0.0, 0.15))

                val = float(np.clip(val, 0.0, 1.0))

                # Inject -999 missing thermal value occasionally (~2%)
                if rng.random() < 0.02:
                    raw_val = -999.0
                    unit = "fraction"
                elif rng.random() < prof["pct_prob"]:
                    raw_val = round(val * 100.0, 2)
                    unit = "pct"
                else:
                    raw_val = round(val, 4)
                    unit = "fraction"

                delay = int(rng.integers(prof["delay_range"][0], prof["delay_range"][1] + 1))
                avail = t + delay
                q_hint = round(float(np.clip(0.92 - prof["noise"] * 1.4 + rng.normal(0, 0.04), 0.25, 0.99)), 2)

                thermal_rows.append(
                    {
                        "packet_id": f"{scen}_T{pkt_id:06d}",
                        "scenario_id": scen,
                        "source_id": src,
                        "cell_id": idx_to_cell_id(r * GRID_SIZE + c),
                        "event_step": t,
                        "available_step": avail,
                        "thermal_value": raw_val,
                        "thermal_unit": unit,
                        "quality_hint": q_hint,
                        "data_origin": "SYNTHETIC",
                    }
                )
                pkt_id += 1

        # Weather packets from SAT_A and GROUND_A
        wt = weather_true.iloc[t]
        for wsrc, wdelay in [("GROUND_A", 0), ("SAT_A", 2)]:
            ws_ms = float(wt["wind_speed_ms"]) + float(rng.normal(0, 0.45 if wsrc == "SAT_A" else 0.25))
            wd = float(wt["wind_dir_deg"]) + float(rng.normal(0, 5.0 if wsrc == "SAT_A" else 2.5))
            # Deliberately wrap some directions outside [0, 360) for Milestone 1
            if rng.random() < 0.14:
                wd += 360.0 if rng.random() < 0.5 else -360.0
            # Deliberately mix km/h and m/s
            if rng.random() < 0.30:
                ws_out = round(max(0.0, ws_ms * 3.6), 2)
                ws_unit = "km/h"
            else:
                ws_out = round(max(0.0, ws_ms), 2)
                ws_unit = "m/s"
            # Occasional -999 sentinel
            if rng.random() < 0.03:
                ws_out = -999.0
            weather_rows.append(
                {
                    "scenario_id": scen,
                    "source_id": wsrc,
                    "event_step": t,
                    "available_step": t + wdelay,
                    "wind_speed": ws_out,
                    "wind_speed_unit": ws_unit,
                    "wind_dir_deg": round(wd, 1),
                    "temp_c": round(float(wt["temp_c"]) + float(rng.normal(0, 0.5)), 1),
                    "rel_humidity_pct": round(float(np.clip(float(wt["rel_humidity_pct"]) + rng.normal(0, 1.2), 5, 95)), 1),
                    "data_origin": "SYNTHETIC",
                }
            )

    # Inject a few duplicate thermal packets for Milestone 1 dedup verification
    if len(thermal_rows) >= 20:
        for i in range(0, 15, 3):
            thermal_rows.append(dict(thermal_rows[i]))

    return thermal_rows, weather_rows


def generate_all(seed: int = 2026) -> None:
    rng = np.random.default_rng(seed)
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    CORE_REF_DIR.mkdir(parents=True, exist_ok=True)

    terrain_df, terrain_arrays = _generate_terrain(rng)
    terrain_df.to_csv(CORE_REF_DIR / "terrain.csv", index=False)

    weather_truth_map = _generate_weather_truth(rng, total_steps=80)
    # Intentionally include future steps (up to 80) so Milestone 2 leak check flags it!
    weather_ref = pd.concat(weather_truth_map.values(), ignore_index=True)
    weather_ref.to_csv(CORE_REF_DIR / "weather.csv", index=False)

    # Resources: 6 containment units
    resources_df = pd.DataFrame(
        [
            {"unit_id": "UNIT_1", "name": "Engine Alpha", "type": "ground_engine", "start_cell": "C1414", "speed_cells_per_step": 3.0, "capacity": 18, "cooldown_steps": 2, "effectiveness": 0.78, "data_origin": "SYNTHETIC"},
            {"unit_id": "UNIT_2", "name": "Engine Bravo", "type": "ground_engine", "start_cell": "C1450", "speed_cells_per_step": 3.0, "capacity": 18, "cooldown_steps": 2, "effectiveness": 0.78, "data_origin": "SYNTHETIC"},
            {"unit_id": "UNIT_3", "name": "Hotshot Crew 1", "type": "hand_crew", "start_cell": "C2612", "speed_cells_per_step": 2.2, "capacity": 22, "cooldown_steps": 1, "effectiveness": 0.70, "data_origin": "SYNTHETIC"},
            {"unit_id": "UNIT_4", "name": "Hotshot Crew 2", "type": "hand_crew", "start_cell": "C2652", "speed_cells_per_step": 2.2, "capacity": 22, "cooldown_steps": 1, "effectiveness": 0.70, "data_origin": "SYNTHETIC"},
            {"unit_id": "UNIT_5", "name": "Helitack One", "type": "helicopter", "start_cell": "C0832", "speed_cells_per_step": 6.5, "capacity": 12, "cooldown_steps": 3, "effectiveness": 0.90, "data_origin": "SYNTHETIC"},
            {"unit_id": "UNIT_6", "name": "Dozer Rig", "type": "dozer", "start_cell": "C3432", "speed_cells_per_step": 2.0, "capacity": 24, "cooldown_steps": 2, "effectiveness": 0.84, "data_origin": "SYNTHETIC"},
        ]
    )
    resources_df.to_csv(CORE_REF_DIR / "resources.csv", index=False)

    # Historical transitions reference
    hist_rows = [
        {"fuel_class": "dense_forest", "wind_bin": "low", "slope_bin": "flat", "ignition_prob": 0.14, "burnout_steps": 6, "data_origin": "SYNTHETIC"},
        {"fuel_class": "dense_forest", "wind_bin": "high", "slope_bin": "steep", "ignition_prob": 0.42, "burnout_steps": 5, "data_origin": "SYNTHETIC"},
        {"fuel_class": "shrub_grass", "wind_bin": "low", "slope_bin": "flat", "ignition_prob": 0.18, "burnout_steps": 4, "data_origin": "SYNTHETIC"},
        {"fuel_class": "shrub_grass", "wind_bin": "high", "slope_bin": "steep", "ignition_prob": 0.49, "burnout_steps": 3, "data_origin": "SYNTHETIC"},
        {"fuel_class": "water_rock", "wind_bin": "any", "slope_bin": "any", "ignition_prob": 0.00, "burnout_steps": 0, "data_origin": "SYNTHETIC"},
    ]
    pd.DataFrame(hist_rows).to_csv(CORE_REF_DIR / "historical_transitions.csv", index=False)

    # Sensor sources catalog
    sensors_df = pd.DataFrame(
        [
            {"source_id": "DRONE_A", "platform": "Tactical UAV", "nominal_latency_steps": 1, "nominal_noise": 0.07, "spatial_precision": "high", "notes": "Fast local sweep, high reliability", "data_origin": "SYNTHETIC"},
            {"source_id": "DRONE_B", "platform": "Relay UAV", "nominal_latency_steps": 3, "nominal_noise": 0.11, "spatial_precision": "medium", "notes": "Comms blackout window simulated at steps 24-32", "data_origin": "SYNTHETIC"},
            {"source_id": "SAT_A", "platform": "LEO Thermal Sat", "nominal_latency_steps": 4, "nominal_noise": 0.16, "spatial_precision": "coarse", "notes": "Wide coverage, higher latency & noise", "data_origin": "SYNTHETIC"},
            {"source_id": "GROUND_A", "platform": "Field Beacon", "nominal_latency_steps": 0, "nominal_noise": 0.05, "spatial_precision": "high", "notes": "Sparse coverage, occasional drift/outlier at steps 40-48", "data_origin": "SYNTHETIC"},
        ]
    )
    sensors_df.to_csv(DATA_DIR / "sensor_sources.csv", index=False)

    # Scenario catalog
    scenario_df = pd.DataFrame(
        [
            {"scenario_id": "CAL01", "role": "calibration", "labelled": 1, "ignition_cell": IGNITION_CELL, "grid_size": GRID_SIZE, "cell_size_m": CELL_SIZE_M, "step_minutes": STEP_MINUTES, "data_origin": "SYNTHETIC"},
            {"scenario_id": "BLIND01", "role": "blind_eval", "labelled": 0, "ignition_cell": IGNITION_CELL, "grid_size": GRID_SIZE, "cell_size_m": CELL_SIZE_M, "step_minutes": STEP_MINUTES, "data_origin": "SYNTHETIC"},
            {"scenario_id": "BLIND02", "role": "blind_eval", "labelled": 0, "ignition_cell": IGNITION_CELL, "grid_size": GRID_SIZE, "cell_size_m": CELL_SIZE_M, "step_minutes": STEP_MINUTES, "data_origin": "SYNTHETIC"},
        ]
    )
    scenario_df.to_csv(DATA_DIR / "scenario_catalog.csv", index=False)

    # Checkpoints
    cp_rows = []
    for scen in ["CAL01", "BLIND01", "BLIND02"]:
        for step in CHECKPOINT_STEPS:
            cp_rows.append({"scenario_id": scen, "cutoff_step": step, "minutes_elapsed": step * STEP_MINUTES, "data_origin": "SYNTHETIC"})
    pd.DataFrame(cp_rows).to_csv(DATA_DIR / "checkpoints.csv", index=False)

    all_thermal: list[dict] = []
    all_weather: list[dict] = []
    cal_truth_rows: list[dict] = []
    burnable_flat = terrain_arrays["burnable"].ravel()

    for idx_s, scen in enumerate(["CAL01", "BLIND01", "BLIND02"]):
        s_rng = np.random.default_rng(seed + 100 * (idx_s + 1))
        states = _simulate_ground_truth(terrain_arrays, weather_truth_map[scen], s_rng, total_steps=80)
        t_pkts, w_pkts = _build_packets(scen, states, weather_truth_map[scen], s_rng, max_step=72)
        all_thermal.extend(t_pkts)
        all_weather.extend(w_pkts)

        if scen == "CAL01":
            for cp in CHECKPOINT_STEPS:
                cur = states[cp].ravel()
                st3 = states[cp + 3].ravel()
                st6 = states[cp + 6].ravel()
                burning_now = (cur == 1).astype(int)
                affected_now = (cur >= 1).astype(int)
                new_affected_3 = ((cur == 0) & (st3 >= 1)).astype(int)
                new_affected_6 = ((cur == 0) & (st6 >= 1)).astype(int)
                for cid in range(NUM_CELLS):
                    cal_truth_rows.append(
                        {
                            "scenario_id": "CAL01",
                            "cutoff_step": cp,
                            "cell_id": idx_to_cell_id(cid),
                            "burning_now": int(burning_now[cid]),
                            "affected_now": int(affected_now[cid]),
                            "new_affected_3": int(new_affected_3[cid]),
                            "new_affected_6": int(new_affected_6[cid]),
                            "burnable": int(burnable_flat[cid]),
                            "data_origin": "SYNTHETIC",
                        }
                    )

    pd.DataFrame(all_thermal).to_csv(DATA_DIR / "thermal_packets.csv", index=False)
    pd.DataFrame(all_weather).to_csv(DATA_DIR / "weather_packets.csv", index=False)
    pd.DataFrame(cal_truth_rows).to_csv(DATA_DIR / "calibration_truth.csv", index=False)

    SYNTHETIC_MARKER.write_text(
        "SYNTHETIC development data generated because no CSV files were present in the supplied zip.\n"
        "Replace CSV files in data/ and remove this flag file to switch to real hackathon data.\n",
        encoding="utf-8",
    )
    print(f"[SYNTHETIC] Generated dataset in {DATA_DIR}")


if __name__ == "__main__":
    generate_all()
