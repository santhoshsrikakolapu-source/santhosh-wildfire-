# 2-Minute Demo Script — FIRELINE: BLACKOUT

## 0:00–0:20 — Problem & Overview
- Open **Overview**.
- Point out the **SYNTHETIC DATA** banner (honest disclosure because the zip had no CSVs) and the **100% Offline Mode** pill (no CDNs, fonts, or map tiles).
- Highlight the 6-stage pipeline and headline metrics: `+60m AUC`, `Brier score`, `Containment gain %` with 95% CI, and `Wins-Ties-Losses`.

## 0:20–0:40 — Data Quality & Anti-Leakage Gate
- Open **Data Quality**.
- Show exact fix counts: `-999 -> NaN`, `pct -> fraction`, `km/h -> m/s`, `ft -> m`, wind directions wrapped `mod 360`, duplicates removed.
- Emphasize that missing thermal values are **deferred until after the packet gate**, and show the **Reference Weather Leak Audit** blocking `core_reference/weather.csv` because it contains future timesteps.

## 0:40–1:00 — Sensor Reliability & Belief vs Truth
- Open **Sensor Reliability**: show `DRONE_A`, `DRONE_B`, `SAT_A`, `GROUND_A` evolving over time strictly from packets with `available_step <= t`.
- Open **Belief vs Truth**: scrub the checkpoint slider (`18 → 66`). Show **Out-of-Fold Bayesian Belief**, **Shannon Entropy Uncertainty**, and **CAL01 Ground Truth** side by side. Hover cells to inspect exact IDs and values.

## 1:00–1:25 — Forecast Explorer & Metrics Dashboard
- Open **Forecast Explorer**: toggle `CAL01 (OOF)` → `BLIND01` → `BLIND02`, showing `+30m` and `+60m` heatmaps with wind vector overlay.
- Open **Metrics Dashboard**: point to the honest **single-fire optimism disclaimer**, compare `Hybrid (CA + GBDT)` vs `CA Only` vs `Belief Only`, and show the **Calibration Curves**.

## 1:25–1:50 — Live Simulation & Baseline vs Optimised
- Open **Live Simulation**: click **Play**, adjust speed, show 6 containment units moving with target vectors, capacity bars, and live **cooldown timers**.
- Open **Baseline vs Optimised**: run the paired replay side by side, and highlight the 50-seed table (mean, median, 95% CI, wins/ties/losses, and **Ablation without forecast**).

## 1:50–2:00 — Exports & Close
- Show **Method** page and one-click `BLIND01_predictions.csv` / `BLIND02_predictions.csv` exports.

---

## Likely Judge Questions & Crisp Answers

1. **How do you prove there is zero future leakage?**
   - Every packet access goes through `get_gated_snapshot(scenario_id, cutoff_step)` with `available_step <= t`. `test_packet_gate_blocks_future_corruption` corrupts and injects adversarial packets arriving at `t+1` and asserts exact equality of inputs, reliability scores, and beliefs.
2. **Are your CAL01 metrics in-sample?**
   - No. Both displayed CAL01 predictions and metrics use **leave-one-checkpoint-out (LOCO)** out-of-fold predictions. Isotonic calibration is fit strictly on inner out-of-fold predictions of the training checkpoints.
3. **Why might your AUC look optimistic?**
   - All 5 checkpoints come from a single fire (`CAL01`), so we explicitly disclose on both the Metrics Dashboard and README that scores are optimistic for unseen fires.
4. **How do you handle late packets?**
   - Packets arriving by `t` with `event_step < t` are replayed chronologically at their `event_step` with time-decay transition shift toward `burnt`.
5. **Did forcing units apart help containment?**
   - We tuned `spread_penalty` on 12 separate tuning seeds before evaluating on 50 held-out seeds, avoiding overfitting and checking whether wide separation hurts containment.
