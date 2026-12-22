"""Shared configuration and grid constants for FIRELINE: BLACKOUT."""

from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"
CORE_REF_DIR = DATA_DIR / "core_reference"
RESULTS_DIR = ROOT_DIR / "results"
EXPORTS_DIR = RESULTS_DIR / "exports"

GRID_SIZE = 64
NUM_CELLS = GRID_SIZE * GRID_SIZE  # 4096 (C0000 - C4095)
CELL_SIZE_M = 100.0
STEP_MINUTES = 10
IGNITION_CELL = "C2015"
IGNITION_IDX = 2015  # row 31, col 31

CHECKPOINT_STEPS = [18, 30, 42, 54, 66]
SCENARIOS = ["CAL01", "BLIND01", "BLIND02"]
SOURCES = ["DRONE_A", "DRONE_B", "SAT_A", "GROUND_A"]

# Cell states for Bayesian filter
STATE_UNBURNT = 0
STATE_BURNING = 1
STATE_BURNT = 2

# Default random seed for reproducible simulation
BASE_SEED = 42

# Marker file written only by generate_synthetic.py
SYNTHETIC_MARKER = DATA_DIR / "SYNTHETIC_DATA.flag"


def cell_id_to_idx(cell_id: str) -> int:
    return int(str(cell_id).strip().lstrip("C"))


def idx_to_cell_id(idx: int) -> str:
    return f"C{int(idx):04d}"


def idx_to_rc(idx: int) -> tuple[int, int]:
    return divmod(int(idx), GRID_SIZE)


def rc_to_idx(r: int, c: int) -> int:
    return int(r) * GRID_SIZE + int(c)


def is_synthetic_data() -> bool:
    return SYNTHETIC_MARKER.exists()
