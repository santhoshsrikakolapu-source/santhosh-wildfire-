# FIRELINE: BLACKOUT

Offline-capable wildfire intelligence web application for degraded-comms, delayed-packet wildfire reconstruction, calibrated spread forecasting, and containment dispatch optimization.

> **Data Notice:** The supplied hackathon zip contained only `PROMPT.md` and an empty `data/` folder. This build includes a clearly labeled **SYNTHETIC** dataset (`data/SYNTHETIC_DATA.flag`) matching the exact schema in `PROMPT.md`. Replace the CSVs in `data/` and remove `data/SYNTHETIC_DATA.flag` to run on real hackathon data.

## Architecture

```mermaid
flowchart LR
  CSV["data/*.csv + core_reference/*.csv"] --> CLN["1. Cleaning (cleaning.py)"]
  CLN --> GATE["2. Strict Packet Gate (available_step <= t)"]
  GATE --> REL["3. Source Reliability (reliability.py)"]
  REL --> BEL["4. Bayesian Filter (reconstruction.py)"]
  BEL --> FC["5. CA MC + GBDT + Inner-OOF Isotonic"]
  FC --> CON["6. Containment Optimiser (50+ seeds)"]
  FC --> EXP["7. Blind CSV Export"]
  CLN --> API["FastAPI + Offline Canvas UI"]
  REL --> API
  BEL --> API
  FC --> API
  CON --> API
```

## Quick Start (One Command)

- **Windows:** `run.bat`
- **Linux/macOS:** `chmod +x run.sh && ./run.sh`

Then open `http://127.0.0.1:8000`.

## Manual Reproduction

```bash
pip install -r requirements.txt
python -m src.generate_synthetic   # Only needed if real CSVs are not in data/
python -m src.pipeline             # Runs Milestones 1-7 and writes results/
pytest -v                          # Runs unit & anti-leakage tests
uvicorn app.main:app --host 127.0.0.1 --port 8000
```

## Project Structure

- `src/config.py`: Grid constants (`64×64`, `100 m`, `10 min`, ignition `C2015`).
- `src/generate_synthetic.py`: Labeled synthetic dataset generator with realistic dirty data & delayed/blackout packets.
- `src/cleaning.py`: Milestone 1 unit unification, `-999 -> NaN`, `mod 360`, deduplication, DQ report.
- `src/packet_gate.py`: Milestone 2 strict `available_step <= t` gate, post-gate imputation, reference weather leak audit.
- `src/reliability.py`: Milestone 3 causal multi-factor source reliability scoring over time.
- `src/reconstruction.py`: Milestone 4 per-cell 3-state Bayesian filter with late-packet replay and Shannon entropy uncertainty.
- `src/forecast.py`: Milestone 5 CA Monte Carlo + `HistGradientBoostingClassifier`, LOCO CV, inner-OOF isotonic calibration, monotonicity enforcement.
- `src/containment.py`: Milestone 6 paired 50-seed evaluation (`Baseline` vs `Optimised` vs `Ablation without forecast`).
- `src/export.py`: Milestone 7 CSV exports for `BLIND01` and `BLIND02`.
- `app/main.py` & `app/static/`: FastAPI backend and 100% offline HTML/CSS/JS frontend (zero CDN, fonts, or map tiles).
- `results/`: Precomputed JSONs and exported CSVs for instant demo startup.
- `tests/test_pipeline.py`: Unit tests including adversarial future-packet corruption proof.

## Assumptions & Limitations

1. **Single-fire CV optimism:** All 5 labelled checkpoints (`18, 30, 42, 54, 66`) come from one fire (`CAL01`). Leave-one-checkpoint-out CV prevents same-step leakage and fits isotonic calibration strictly on inner out-of-fold predictions, but scores are optimistic for unseen fires.
2. **Synthetic development data:** Generated metrics reflect the synthetic dataset until real hackathon CSVs are placed in `data/`.
3. **Containment evaluation:** Policies share identical initial states and random draws per seed; the crowding penalty is tuned on separate seeds (`1000..1011`) from evaluation seeds (`5000..5049`).
