"""FastAPI backend for FIRELINE: BLACKOUT.

Serves precomputed results from `results/` plus the offline HTML/CSS/JS frontend.
Zero external network calls or CDN assets.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

ROOT_DIR = Path(__file__).resolve().parent.parent
RESULTS_DIR = ROOT_DIR / "results"
EXPORTS_DIR = RESULTS_DIR / "exports"
STATIC_DIR = Path(__file__).resolve().parent / "static"

app = FastAPI(title="FIRELINE: BLACKOUT", version="1.0.0")


def _load_json(path: Path) -> Any:
    if not path.exists():
        raise HTTPException(status_code=404, detail=f"Precomputed file not found: {path.name}. Run python -m src.pipeline first.")
    return json.loads(path.read_text(encoding="utf-8"))


@app.get("/api/health")
def health() -> dict[str, Any]:
    return {"status": "ok", "results_ready": (RESULTS_DIR / "overview.json").exists()}


@app.get("/api/overview")
def get_overview() -> Any:
    return JSONResponse(_load_json(RESULTS_DIR / "overview.json"))


@app.get("/api/data-quality")
def get_data_quality() -> Any:
    return JSONResponse(_load_json(RESULTS_DIR / "data_quality.json"))


@app.get("/api/reliability")
def get_reliability() -> Any:
    return JSONResponse(_load_json(RESULTS_DIR / "reliability.json"))


@app.get("/api/metrics")
def get_metrics() -> Any:
    return JSONResponse(_load_json(RESULTS_DIR / "metrics.json"))


@app.get("/api/containment")
def get_containment() -> Any:
    return JSONResponse(_load_json(RESULTS_DIR / "containment.json"))


@app.get("/api/terrain")
def get_terrain() -> Any:
    return JSONResponse(_load_json(RESULTS_DIR / "terrain.json"))


@app.get("/api/grid/{scenario_id}/{cutoff_step}")
def get_grid(scenario_id: str, cutoff_step: int) -> Any:
    scen = scenario_id.upper()
    if scen not in ("CAL01", "BLIND01", "BLIND02"):
        raise HTTPException(status_code=400, detail="Unknown scenario_id")
    path = RESULTS_DIR / "grids" / f"{scen}_{int(cutoff_step)}.json"
    return JSONResponse(_load_json(path))


@app.get("/api/exports/{filename}")
def download_export(filename: str) -> FileResponse:
    allowed = {"BLIND01_predictions.csv", "BLIND02_predictions.csv", "blind_predictions_all.csv"}
    if filename not in allowed:
        raise HTTPException(status_code=404, detail="Export not found")
    fpath = EXPORTS_DIR / filename
    if not fpath.exists():
        raise HTTPException(status_code=404, detail="Export file not generated yet")
    return FileResponse(fpath, media_type="text/csv", filename=filename)


app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")


@app.get("/")
def index() -> FileResponse:
    return FileResponse(STATIC_DIR / "index.html")
