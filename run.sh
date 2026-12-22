#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

if [ ! -f "results/overview.json" ]; then
  echo "[FIRELINE] Generating precomputed results..."
  python -m src.pipeline
fi

echo "[FIRELINE] Starting offline server at http://127.0.0.1:8000"
exec uvicorn app.main:app --host 127.0.0.1 --port 8000
