"""Milestone 7: Export blind scenario predictions as CSV."""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pandas as pd

from src.config import EXPORTS_DIR, NUM_CELLS, idx_to_cell_id


def export_blind_predictions(
    blind_preds: dict[str, dict[int, dict[str, np.ndarray]]],
    output_dir: Path = EXPORTS_DIR,
) -> list[str]:
    """Write BLIND01 and BLIND02 prediction CSVs plus a combined CSV."""
    output_dir.mkdir(parents=True, exist_ok=True)
    cell_ids = [idx_to_cell_id(i) for i in range(NUM_CELLS)]
    all_frames: list[pd.DataFrame] = []
    written: list[str] = []

    for scen, step_map in sorted(blind_preds.items()):
        scen_frames: list[pd.DataFrame] = []
        for step in sorted(step_map.keys()):
            p = step_map[step]
            df = pd.DataFrame(
                {
                    "scenario_id": scen,
                    "cutoff_step": int(step),
                    "cell_id": cell_ids,
                    "burning_now": np.round(p["burning_now"], 6),
                    "affected_now": np.round(p["affected_now"], 6),
                    "new_affected_3": np.round(p["new_affected_3"], 6),
                    "new_affected_6": np.round(p["new_affected_6"], 6),
                }
            )
            scen_frames.append(df)
            all_frames.append(df)
        scen_df = pd.concat(scen_frames, ignore_index=True)
        out_path = output_dir / f"{scen}_predictions.csv"
        scen_df.to_csv(out_path, index=False)
        written.append(str(out_path))

    combined = pd.concat(all_frames, ignore_index=True)
    comb_path = output_dir / "blind_predictions_all.csv"
    combined.to_csv(comb_path, index=False)
    written.append(str(comb_path))
    return written
