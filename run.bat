@echo off
cd /d "%~dp0"

if not exist "results\overview.json" (
  echo [FIRELINE] Generating precomputed results...
  python -m src.pipeline
)

echo [FIRELINE] Starting offline server at http://127.0.0.1:8000
uvicorn app.main:app --host 127.0.0.1 --port 8000
