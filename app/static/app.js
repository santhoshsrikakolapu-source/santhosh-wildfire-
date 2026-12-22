/* FIRELINE: BLACKOUT — Offline HTML/CSS/JS Frontend (Zero external dependencies) */
"use strict";

const CHECKPOINTS = [18, 30, 42, 54, 66];
const GRID_SIZE = 64;
const SOURCE_COLORS = {
  DRONE_A: "#10b981",
  DRONE_B: "#f59e0b",
  SAT_A: "#22d3ee",
  GROUND_A: "#f472b6",
};

const PAGE_TITLES = {
  overview: ["Overview", "Causal wildfire reconstruction, forecasting & containment dispatch"],
  "data-quality": ["Data Quality", "Unit unification, sentinel handling, deduplication & weather leak audit"],
  reliability: ["Sensor Reliability", "Causal multi-factor source scoring over time"],
  "belief-truth": ["Belief vs Truth (CAL01)", "Out-of-fold Bayesian state belief, entropy & ground truth"],
  forecast: ["Forecast Explorer", "30-min and 60-min calibrated wildfire spread probabilities"],
  "live-sim": ["Live Simulation", "Animated unit dispatch, suppression & cooldown timers"],
  compare: ["Baseline vs Optimised", "Paired 50-seed evaluation from identical initial conditions"],
  metrics: ["Metrics Dashboard", "Leave-one-checkpoint-out Brier, AUC, Log Loss & calibration"],
  method: ["Method", "Architecture, anti-leakage guarantees, assumptions & limitations"],
};

const state = {
  overview: null,
  dq: null,
  reliability: null,
  metrics: null,
  containment: null,
  terrain: null,
  gridCache: {},
  simTimer: null,
  simPlaying: false,
  simStep: 0,
  cmpTimer: null,
  cmpPlaying: false,
  cmpStep: 0,
};

const $ = (id) => document.getElementById(id);

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} on ${url}`);
  return res.json();
}

async function loadGrid(scen, step) {
  const key = `${scen}_${step}`;
  if (!state.gridCache[key]) {
    state.gridCache[key] = await fetchJson(`/api/grid/${scen}/${step}`);
  }
  return state.gridCache[key];
}

function showTooltip(evt, html) {
  const tip = $("tooltip");
  tip.innerHTML = html;
  tip.classList.remove("hidden");
  tip.style.left = Math.min(window.innerWidth - 250, evt.clientX + 12) + "px";
  tip.style.top = Math.min(window.innerHeight - 120, evt.clientY + 12) + "px";
}
function hideTooltip() { $("tooltip").classList.add("hidden"); }

function fireColor(v) {
  const x = Math.max(0, Math.min(1, v));
  if (x < 0.01) return [20, 26, 38];
  if (x < 0.35) {
    const t = x / 0.35;
    return [20 + t * 160, 26 + t * 57, 38 - t * 29];
  }
  if (x < 0.7) {
    const t = (x - 0.35) / 0.35;
    return [180 + t * 59, 83 - t * 15, 9 + t * 59];
  }
  const t = (x - 0.7) / 0.3;
  return [239 + t * 14, 68 + t * 156, 68 + t * 3];
}

function cyanColor(v) {
  const x = Math.max(0, Math.min(1, v));
  if (x < 0.01) return [18, 24, 36];
  return [18 + x * 210, 24 + x * 218, 36 + x * 219];
}

function drawGridHeatmap(canvas, values, opts = {}) {
  if (!canvas || !values) return;
  const ctx = canvas.getContext("2d");
  const w = canvas.width;
  const h = canvas.height;
  const cw = w / GRID_SIZE;
  const ch = h / GRID_SIZE;
  const burnable = state.terrain ? state.terrain.burnable : null;
  const mode = opts.mode || "fire";

  ctx.clearRect(0, 0, w, h);
  for (let r = 0; r < GRID_SIZE; r++) {
    for (let c = 0; c < GRID_SIZE; c++) {
      const idx = r * GRID_SIZE + c;
      if (burnable && burnable[idx] === 0) {
        ctx.fillStyle = "#1d4ed8";
      } else if (mode === "truth") {
        const tv = values[idx];
        ctx.fillStyle = tv === 2 ? "#ef4444" : tv === 1 ? "#78716c" : "#141a26";
      } else {
        const col = mode === "cyan" ? cyanColor(values[idx]) : fireColor(values[idx]);
        ctx.fillStyle = `rgb(${col[0]|0},${col[1]|0},${col[2]|0})`;
      }
      ctx.fillRect(Math.floor(c * cw), Math.floor(r * ch), Math.ceil(cw), Math.ceil(ch));
    }
  }

  // Optional wind arrow overlay
  if (opts.wind) {
    const cx = w - 36, cy = 36, rad = (opts.wind.wind_dir_deg * Math.PI) / 180;
    const dx = Math.sin(rad) * 18, dy = -Math.cos(rad) * 18;
    ctx.save();
    ctx.fillStyle = "rgba(11,14,20,0.75)";
    ctx.beginPath(); ctx.arc(cx, cy, 24, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = "#22d3ee"; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.moveTo(cx - dx * 0.6, cy - dy * 0.6); ctx.lineTo(cx + dx, cy + dy); ctx.stroke();
    ctx.fillStyle = "#22d3ee";
    ctx.beginPath(); ctx.arc(cx + dx, cy + dy, 3.2, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  canvas.onmousemove = (evt) => {
    const rect = canvas.getBoundingClientRect();
    const c = Math.floor(((evt.clientX - rect.left) / rect.width) * GRID_SIZE);
    const r = Math.floor(((evt.clientY - rect.top) / rect.height) * GRID_SIZE);
    if (r < 0 || r >= GRID_SIZE || c < 0 || c >= GRID_SIZE) return hideTooltip();
    const idx = r * GRID_SIZE + c;
    const cid = "C" + String(idx).padStart(4, "0");
    const val = values[idx];
    const nb = burnable && burnable[idx] === 0 ? " (non-burnable)" : "";
    const extra = opts.tooltipFn ? opts.tooltipFn(idx) : "";
    showTooltip(evt, `<b>${cid}</b> [r${r}, c${c}]${nb}<br>value: ${Number(val).toFixed(3)}${extra}`);
  };
  canvas.onmouseleave = hideTooltip;
}

function drawSimFrame(canvas, frame) {
  if (!canvas || !frame) return;
  const ctx = canvas.getContext("2d");
  const w = canvas.width, h = canvas.height;
  const cw = w / GRID_SIZE, ch = h / GRID_SIZE;
  const burnable = state.terrain ? state.terrain.burnable : null;

  ctx.fillStyle = "#111622";
  ctx.fillRect(0, 0, w, h);

  if (burnable) {
    ctx.fillStyle = "#1e3a8a";
    for (let i = 0; i < burnable.length; i++) {
      if (burnable[i] === 0) {
        const r = (i / GRID_SIZE) | 0, c = i % GRID_SIZE;
        ctx.fillRect(c * cw, r * ch, Math.ceil(cw), Math.ceil(ch));
      }
    }
  }

  ctx.fillStyle = "#57534e";
  for (const idx of frame.burnt_cells || []) {
    const r = (idx / GRID_SIZE) | 0, c = idx % GRID_SIZE;
    ctx.fillRect(c * cw, r * ch, Math.ceil(cw), Math.ceil(ch));
  }
  ctx.fillStyle = "#ef4444";
  for (const idx of frame.burning_cells || []) {
    const r = (idx / GRID_SIZE) | 0, c = idx % GRID_SIZE;
    ctx.fillRect(c * cw, r * ch, Math.ceil(cw), Math.ceil(ch));
  }

  // Draw units + target lines
  for (const u of frame.units || []) {
    const ux = (u.col + 0.5) * cw, uy = (u.row + 0.5) * ch;
    if (u.target_r !== null && u.target_c !== null) {
      ctx.strokeStyle = "rgba(34,211,238,0.45)";
      ctx.lineWidth = 1.2;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(ux, uy);
      ctx.lineTo((u.target_c + 0.5) * cw, (u.target_r + 0.5) * ch);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.beginPath();
    ctx.arc(ux, uy, 6, 0, Math.PI * 2);
    ctx.fillStyle = u.status === "cooldown" ? "#f59e0b" : u.status === "depleted" ? "#64748b" : "#22d3ee";
    ctx.fill();
    ctx.strokeStyle = "#0b0e14";
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
}

/* ---------- PAGE RENDERERS ---------- */

function renderOverview() {
  const o = state.overview;
  const hm = o.headline_metrics;
  $("overview-kpis").innerHTML = [
    ["Data Mode", o.data_label, o.is_synthetic ? "Labeled synthetic dev CSVs" : "Real hackathon CSVs"],
    ["+60m Forecast AUC", hm.new_affected_6_auc ?? "N/A", "CAL01 LOCO out-of-fold"],
    ["+60m Brier Score", hm.new_affected_6_brier, "Calibrated probability error"],
    ["Containment Gain", `${hm.containment_improvement_pct > 0 ? "+" : ""}${hm.containment_improvement_pct}%`, `95% CI [${hm.containment_ci_95[0]}%, ${hm.containment_ci_95[1]}%]`],
    ["Paired W-T-L", hm.wins_ties_losses, "Optimised vs Nearest-Fire (50 seeds)"],
    ["DQ Fixes Applied", o.dq_totals.unit_conversions + o.dq_totals.sentinels_replaced + o.dq_totals.duplicates_removed, "Units, -999, duplicates"],
  ].map(([l, v, s]) => `<div class="kpi-card"><div class="kpi-label">${l}</div><div class="kpi-value">${v}</div><div class="kpi-sub">${s}</div></div>`).join("");

  $("overview-scenarios").innerHTML = `<table><thead><tr><th>Scenario</th><th>Role</th><th>Labelled</th><th>Ignition</th></tr></thead><tbody>` +
    o.scenarios.map(s => `<tr><td><strong>${s.scenario_id}</strong></td><td>${s.role}</td><td>${s.labelled ? "Yes" : "No"}</td><td>${s.ignition_cell}</td></tr>`).join("") +
    `</tbody></table>`;

  $("overview-exports").innerHTML = o.exports.map(f => `<a class="btn primary" href="/api/exports/${f}" download>↓ ${f}</a>`).join("");
}

function renderDataQuality() {
  const dq = state.dq;
  const t = dq.totals;
  $("dq-kpis").innerHTML = [
    ["Sentinels (-999→NaN)", t.sentinels_replaced, "Replaced before unit conversion"],
    ["Unit Conversions", t.unit_conversions, "pct→frac, km/h→m/s, ft→m"],
    ["Wind Wrapped (mod 360)", t.wind_dir_wrapped, "Normalized to [0, 360)"],
    ["Duplicates Removed", t.duplicates_removed, "Cells + thermal/weather packets"],
    ["Deferred Thermal NaN", t.deferred_missing_thermal, "Imputed strictly post-gate"],
  ].map(([l, v, s]) => `<div class="kpi-card"><div class="kpi-label">${l}</div><div class="kpi-value">${v}</div><div class="kpi-sub">${s}</div></div>`).join("");

  const wa = dq.weather_reference_audit;
  $("dq-weather-audit").innerHTML = `<h3>Reference Weather Leak Audit <span class="pill ${wa.safe_for_forecasting ? "pill-green" : "pill-red"}">${wa.safe_for_forecasting ? "SAFE" : "FUTURE VALUES BLOCKED"}</span></h3>
    <p class="muted" style="margin:0;">File: <code>${wa.file}</code> · Step range: <strong>${wa.min_step}–${wa.max_step}</strong> (earliest checkpoint: ${wa.earliest_checkpoint})<br>${wa.policy}</p>`;

  const rows = [];
  for (const [tbl, fix] of Object.entries(dq.fixes)) {
    for (const [k, v] of Object.entries(fix)) {
      rows.push(`<tr><td><code>${tbl}</code></td><td>${k}</td><td><strong>${v}</strong></td></tr>`);
    }
  }
  $("dq-fixes-table").innerHTML = `<table><thead><tr><th>Table</th><th>Metric</th><th>Count</th></tr></thead><tbody>${rows.join("")}</tbody></table>`;

  $("dq-files-table").innerHTML = `<table><thead><tr><th>File</th><th>Rows</th><th>Cols</th></tr></thead><tbody>` +
    dq.files_loaded.map(f => `<tr><td><code>${f.file}</code></td><td>${f.rows}</td><td>${f.columns.length}</td></tr>`).join("") + `</tbody></table>`;
  $("dq-notes").innerHTML = dq.notes.map(n => `<li>${n}</li>`).join("");
}

function renderReliability() {
  const scen = $("rel-scenario").value;
  const tl = state.reliability.timelines[scen] || [];
  const canvas = $("rel-chart");
  const ctx = canvas.getContext("2d");
  const W = canvas.width, H = canvas.height;
  const pad = { l: 48, r: 20, t: 20, b: 36 };
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = "#0f131b"; ctx.fillRect(0, 0, W, H);

  // Grid lines
  ctx.strokeStyle = "#202a3d"; ctx.lineWidth = 1;
  ctx.font = "11px ui-monospace, monospace"; ctx.fillStyle = "#8b99b2";
  for (let y = 0; y <= 1.01; y += 0.2) {
    const py = pad.t + (1 - y) * (H - pad.t - pad.b);
    ctx.beginPath(); ctx.moveTo(pad.l, py); ctx.lineTo(W - pad.r, py); ctx.stroke();
    ctx.fillText(y.toFixed(1), 10, py + 4);
  }
  const steps = tl.map(d => d.step);
  const xPos = (i) => pad.l + (i / Math.max(steps.length - 1, 1)) * (W - pad.l - pad.r);
  steps.forEach((s, i) => ctx.fillText("t" + s, xPos(i) - 8, H - 12));

  const srcs = Object.keys(SOURCE_COLORS);
  for (const src of srcs) {
    ctx.strokeStyle = SOURCE_COLORS[src]; ctx.lineWidth = 2.5;
    ctx.beginPath();
    tl.forEach((pt, i) => {
      const val = pt.sources[src] ? pt.sources[src].reliability : 0.5;
      const px = xPos(i), py = pad.t + (1 - val) * (H - pad.t - pad.b);
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    });
    ctx.stroke();
    tl.forEach((pt, i) => {
      const val = pt.sources[src] ? pt.sources[src].reliability : 0.5;
      const px = xPos(i), py = pad.t + (1 - val) * (H - pad.t - pad.b);
      ctx.fillStyle = SOURCE_COLORS[src];
      ctx.beginPath(); ctx.arc(px, py, 3.2, 0, Math.PI * 2); ctx.fill();
    });
  }

  $("rel-legend").innerHTML = srcs.map(s => `<span class="leg"><i style="background:${SOURCE_COLORS[s]}"></i>${s}</span>`).join("");

  const last = tl[tl.length - 1];
  if (last) {
    $("rel-table").innerHTML = `<table><thead><tr><th>Source</th><th>Reliability</th><th>Neighbour</th><th>Cross-Src</th><th>Physics</th><th>Latency</th><th>CAL01 Truth</th><th>Avg Lat</th><th>Packets</th></tr></thead><tbody>` +
      srcs.map(s => {
        const d = last.sources[s];
        return `<tr><td><strong style="color:${SOURCE_COLORS[s]}">${s}</strong></td><td><strong>${d.reliability.toFixed(3)}</strong></td><td>${d.neighbour_agreement.toFixed(3)}</td><td>${d.cross_source_agreement.toFixed(3)}</td><td>${d.physical_plausibility.toFixed(3)}</td><td>${d.latency_score.toFixed(3)}</td><td>${d.cal01_truth_score.toFixed(3)}</td><td>${d.mean_latency_steps}</td><td>${d.packet_count}</td></tr>`;
      }).join("") + `</tbody></table>`;
  }
}

async function renderBeliefTruth() {
  const idx = Number($("bt-step").value);
  const step = CHECKPOINTS[idx];
  $("bt-step-label").textContent = `t = ${step} (${step * 10} min)`;
  const g = await loadGrid("CAL01", step);
  const s = g.summary;
  $("bt-summary").innerHTML = `
    <div>Expected Burning: <strong>${s.expected_burning_cells}</strong></div>
    <div>Expected Affected: <strong>${s.expected_affected_cells}</strong></div>
    <div>Mean Uncertainty: <strong>${s.mean_uncertainty}</strong></div>
    <div>Observed Cells: <strong>${s.observed_cells}</strong></div>
    <div>Late Packets Replayed: <strong>${s.late_packets_replayed}</strong></div>
  `;
  drawGridHeatmap($("canvas-bt-belief"), g.belief.p_affected, { mode: "fire", wind: s.weather_summary });
  drawGridHeatmap($("canvas-bt-uncert"), g.belief.uncertainty, { mode: "cyan" });
  const truthComp = g.truth.affected_now.map((a, i) => g.truth.burning_now[i] === 1 ? 2 : (a === 1 ? 1 : 0));
  drawGridHeatmap($("canvas-bt-truth"), truthComp, { mode: "truth" });
}

async function renderForecast() {
  const scen = $("fc-scenario").value;
  const step = CHECKPOINTS[Number($("fc-step").value)];
  $("fc-step-label").textContent = `t = ${step} (${step * 10} min)`;
  const g = await loadGrid(scen, step);
  const badge = $("fc-oof-badge");
  if (g.is_out_of_fold) {
    badge.textContent = "OUT-OF-FOLD (NO IN-SAMPLE)";
    badge.className = "pill pill-amber";
  } else {
    badge.textContent = "BLIND PREDICTION";
    badge.className = "pill pill-cyan";
  }
  const w = g.summary.weather_summary;
  $("fc-weather-strip").innerHTML = `
    <div>Gated Wind: <strong>${w.wind_speed_ms} m/s @ ${w.wind_dir_deg}°</strong></div>
    <div>Temp: <strong>${w.temp_c}°C</strong></div>
    <div>RH: <strong>${w.rel_humidity_pct}%</strong></div>
    <div>Late Packets Replayed: <strong>${g.summary.late_packets_replayed}</strong></div>
  `;
  drawGridHeatmap($("canvas-fc-3"), g.forecast.new_affected_3, { mode: "fire", wind: w });
  drawGridHeatmap($("canvas-fc-6"), g.forecast.new_affected_6, { mode: "fire", wind: w });
  drawGridHeatmap($("canvas-fc-burn"), g.forecast.burning_now, { mode: "fire" });
  drawGridHeatmap($("canvas-fc-aff"), g.forecast.affected_now, { mode: "fire" });
}

function renderLiveSimFrame() {
  const policy = $("sim-policy").value;
  const frames = state.containment.replay[policy];
  const maxStep = frames.length - 1;
  $("sim-scrubber").max = String(maxStep);
  state.simStep = Math.max(0, Math.min(maxStep, state.simStep));
  $("sim-scrubber").value = String(state.simStep);
  $("sim-step-label").textContent = `${state.simStep} / ${maxStep}`;
  const f = frames[state.simStep];
  drawSimFrame($("canvas-sim-live"), f);
  $("sim-stats").innerHTML = `<div>Burning: <strong>${f.burning_count}</strong></div><div>Affected: <strong>${f.affected_count} ha</strong></div><div>Seed: <strong>${state.containment.replay.seed}</strong></div>`;
  $("sim-units-list").innerHTML = f.units.map(u => {
    const pct = Math.round((u.remaining / Math.max(u.capacity, 1)) * 100);
    const pillCls = u.status === "cooldown" ? "pill-amber" : u.status === "depleted" ? "pill-red" : "pill-cyan";
    return `<div class="unit-row">
      <div class="unit-head"><strong>${u.name}</strong><span class="pill ${pillCls}">${u.status.toUpperCase()}${u.cooldown_left > 0 ? " (" + u.cooldown_left + ")" : ""}</span></div>
      <div class="unit-bar-bg"><div class="unit-bar-fill" style="width:${pct}%"></div></div>
      <div class="muted" style="margin-top:4px;display:flex;justify-content:space-between;"><span>Cap: ${u.remaining}/${u.capacity}</span><span>Pos: (${u.row.toFixed(1)}, ${u.col.toFixed(1)})</span></div>
    </div>`;
  }).join("");
}

function toggleSimPlay() {
  state.simPlaying = !state.simPlaying;
  $("sim-play-btn").textContent = state.simPlaying ? "⏸ Pause" : "▶ Play";
  if (state.simPlaying) {
    const tick = () => {
      if (!state.simPlaying) return;
      const frames = state.containment.replay[$("sim-policy").value];
      if (state.simStep < frames.length - 1) {
        state.simStep++;
        renderLiveSimFrame();
      } else {
        state.simPlaying = false;
        $("sim-play-btn").textContent = "▶ Play";
        return;
      }
      const speed = Number($("sim-speed").value);
      state.simTimer = setTimeout(tick, Math.max(80, 420 / speed));
    };
    tick();
  } else {
    clearTimeout(state.simTimer);
  }
}

function renderCompareStatic() {
  const c = state.containment;
  const cmp = c.comparison;
  $("cmp-kpis").innerHTML = [
    ["Mean Burned Reduction", `${cmp.mean_pct_improvement > 0 ? "+" : ""}${cmp.mean_pct_improvement}%`, `95% CI [${cmp.ci_95_low}%, ${cmp.ci_95_high}%]`],
    ["Median Improvement", `${cmp.median_pct_improvement > 0 ? "+" : ""}${cmp.median_pct_improvement}%`, `${c.n_eval_seeds} paired seeds`],
    ["Wins / Ties / Losses", `${cmp.wins} / ${cmp.ties} / ${cmp.losses}`, "Optimised vs Baseline"],
    ["Ablation (No Forecast)", `${cmp.ablation_vs_baseline_pct > 0 ? "+" : ""}${cmp.ablation_vs_baseline_pct}%`, `Spread penalty tuned: ${c.selected_spread_penalty}`],
  ].map(([l, v, s]) => `<div class="kpi-card"><div class="kpi-label">${l}</div><div class="kpi-value">${v}</div><div class="kpi-sub">${s}</div></div>`).join("");

  $("cmp-table").innerHTML = `<table><thead><tr><th>Policy</th><th>Mean Area (ha)</th><th>Median (ha)</th><th>Containment (m)</th><th>Resources</th></tr></thead><tbody>
    <tr><td>Baseline (Nearest)</td><td>${c.baseline.mean_burned_area_ha}</td><td>${c.baseline.median_burned_area_ha}</td><td>${c.baseline.mean_containment_min}</td><td>${c.baseline.mean_resources_used}</td></tr>
    <tr><td><strong>Optimised (Forecast+Unc)</strong></td><td><strong>${c.optimised.mean_burned_area_ha}</strong></td><td><strong>${c.optimised.median_burned_area_ha}</strong></td><td><strong>${c.optimised.mean_containment_min}</strong></td><td><strong>${c.optimised.mean_resources_used}</strong></td></tr>
    <tr><td>Ablation (No Forecast)</td><td>${c.ablation_no_forecast.mean_burned_area_ha}</td><td>${c.ablation_no_forecast.median_burned_area_ha}</td><td>${c.ablation_no_forecast.mean_containment_min}</td><td>${c.ablation_no_forecast.mean_resources_used}</td></tr>
  </tbody></table>`;

  // Paired seeds chart
  const canvas = $("cmp-chart");
  const ctx = canvas.getContext("2d");
  const W = canvas.width, H = canvas.height;
  const pad = { l: 42, r: 16, t: 16, b: 30 };
  ctx.clearRect(0, 0, W, H); ctx.fillStyle = "#0f131b"; ctx.fillRect(0, 0, W, H);
  const samples = c.paired_seed_samples;
  const maxY = Math.max(...samples.flatMap(s => [s.baseline_ha, s.optimised_ha])) * 1.08;
  const xPos = (i) => pad.l + (i / Math.max(samples.length - 1, 1)) * (W - pad.l - pad.r);
  const yPos = (v) => pad.t + (1 - v / maxY) * (H - pad.t - pad.b);

  ctx.strokeStyle = "#ef4444"; ctx.lineWidth = 1.6; ctx.beginPath();
  samples.forEach((s, i) => i === 0 ? ctx.moveTo(xPos(i), yPos(s.baseline_ha)) : ctx.lineTo(xPos(i), yPos(s.baseline_ha)));
  ctx.stroke();

  ctx.strokeStyle = "#10b981"; ctx.lineWidth = 1.8; ctx.beginPath();
  samples.forEach((s, i) => i === 0 ? ctx.moveTo(xPos(i), yPos(s.optimised_ha)) : ctx.lineTo(xPos(i), yPos(s.optimised_ha)));
  ctx.stroke();

  ctx.fillStyle = "#8b99b2"; ctx.font = "11px ui-monospace, monospace";
  ctx.fillText(Math.round(maxY) + " ha", 4, pad.t + 10);
  ctx.fillText("Red: Baseline   Green: Optimised", pad.l, H - 10);
  renderCompareFrame();
}

function renderCompareFrame() {
  const bFrames = state.containment.replay.baseline;
  const oFrames = state.containment.replay.optimised;
  const maxS = Math.max(bFrames.length, oFrames.length) - 1;
  state.cmpStep = Math.max(0, Math.min(maxS, state.cmpStep));
  const bf = bFrames[Math.min(state.cmpStep, bFrames.length - 1)];
  const of = oFrames[Math.min(state.cmpStep, oFrames.length - 1)];
  drawSimFrame($("canvas-cmp-base"), bf);
  drawSimFrame($("canvas-cmp-opt"), of);
  $("cmp-step-label").textContent = `Step ${state.cmpStep} / ${maxS}`;
  $("cmp-base-area").textContent = `${bf.affected_count} ha`;
  $("cmp-opt-area").textContent = `${of.affected_count} ha`;
}

function toggleComparePlay() {
  state.cmpPlaying = !state.cmpPlaying;
  $("cmp-play-btn").textContent = state.cmpPlaying ? "⏸ Pause" : "▶ Play Paired Replay";
  if (state.cmpPlaying) {
    const tick = () => {
      if (!state.cmpPlaying) return;
      const maxS = Math.max(state.containment.replay.baseline.length, state.containment.replay.optimised.length) - 1;
      if (state.cmpStep < maxS) {
        state.cmpStep++;
        renderCompareFrame();
      } else {
        state.cmpPlaying = false;
        $("cmp-play-btn").textContent = "▶ Play Paired Replay";
        return;
      }
      state.cmpTimer = setTimeout(tick, 220);
    };
    tick();
  } else {
    clearTimeout(state.cmpTimer);
  }
}

function drawCalibrationCurve(canvas, bins, label) {
  const ctx = canvas.getContext("2d");
  const W = canvas.width, H = canvas.height;
  const pad = { l: 44, r: 18, t: 18, b: 36 };
  ctx.clearRect(0, 0, W, H); ctx.fillStyle = "#0f131b"; ctx.fillRect(0, 0, W, H);
  const px = (x) => pad.l + x * (W - pad.l - pad.r);
  const py = (y) => pad.t + (1 - y) * (H - pad.t - pad.b);

  ctx.strokeStyle = "#334155"; ctx.setLineDash([4, 4]);
  ctx.beginPath(); ctx.moveTo(px(0), py(0)); ctx.lineTo(px(1), py(1)); ctx.stroke();
  ctx.setLineDash([]);

  ctx.strokeStyle = "#f97316"; ctx.lineWidth = 2.4; ctx.beginPath();
  bins.forEach((b, i) => i === 0 ? ctx.moveTo(px(b.mean_pred), py(b.mean_true)) : ctx.lineTo(px(b.mean_pred), py(b.mean_true)));
  ctx.stroke();

  bins.forEach(b => {
    ctx.fillStyle = "#fde047";
    ctx.beginPath(); ctx.arc(px(b.mean_pred), py(b.mean_true), 4, 0, Math.PI * 2); ctx.fill();
  });

  ctx.fillStyle = "#8b99b2"; ctx.font = "11px ui-monospace, monospace";
  ctx.fillText("1.0", 12, pad.t + 6); ctx.fillText("0.0", 12, H - pad.b);
  ctx.fillText("Mean Predicted Prob (" + label + ")", pad.l + 40, H - 10);
}

function renderMetrics() {
  const m = state.metrics;
  $("metrics-note").textContent = "Honest Validation Disclosure: " + m.validation_note;
  const targets = ["burning_now", "affected_now", "new_affected_3", "new_affected_6"];
  $("metrics-table").innerHTML = `<table><thead><tr><th>Target</th><th>Hybrid Brier</th><th>CA-Only Brier</th><th>Belief-Only Brier</th><th>Hybrid AUC</th><th>CA-Only AUC</th><th>Hybrid LogLoss</th></tr></thead><tbody>` +
    targets.map(t => {
      const h = m.hybrid[t], ca = m.ca_only[t], b = m.belief_only[t];
      return `<tr><td><code>${t}</code></td><td><strong>${h.brier}</strong></td><td>${ca.brier}</td><td>${b.brier}</td><td><strong>${h.auc ?? "N/A"}</strong></td><td>${ca.auc ?? "N/A"}</td><td>${h.log_loss}</td></tr>`;
    }).join("") + `</tbody></table>`;

  drawCalibrationCurve($("cal-curve-3"), m.hybrid.new_affected_3.calibration_curve, "+30m");
  drawCalibrationCurve($("cal-curve-6"), m.hybrid.new_affected_6.calibration_curve, "+60m");

  $("metrics-per-cp").innerHTML = `<table><thead><tr><th>Held-out Step</th><th>burning_now AUC</th><th>affected_now AUC</th><th>new_affected_3 Brier / AUC</th><th>new_affected_6 Brier / AUC</th></tr></thead><tbody>` +
    m.per_checkpoint.map(cp => {
      const x = cp.metrics;
      return `<tr><td><strong>t = ${cp.cutoff_step}</strong></td><td>${x.burning_now.auc ?? "N/A"}</td><td>${x.affected_now.auc ?? "N/A"}</td><td>${x.new_affected_3.brier} / ${x.new_affected_3.auc ?? "N/A"}</td><td>${x.new_affected_6.brier} / ${x.new_affected_6.auc ?? "N/A"}</td></tr>`;
    }).join("") + `</tbody></table>`;
}

function switchPage(pageId) {
  document.querySelectorAll(".nav-btn").forEach(b => b.classList.toggle("active", b.dataset.page === pageId));
  document.querySelectorAll(".page").forEach(p => p.classList.toggle("active", p.id === "page-" + pageId));
  const [title, sub] = PAGE_TITLES[pageId] || ["FIRELINE", ""];
  $("page-title").textContent = title;
  $("page-subtitle").textContent = sub;
  $("sidebar").classList.remove("open");

  if (pageId === "data-quality") renderDataQuality();
  if (pageId === "reliability") renderReliability();
  if (pageId === "belief-truth") renderBeliefTruth();
  if (pageId === "forecast") renderForecast();
  if (pageId === "live-sim") renderLiveSimFrame();
  if (pageId === "compare") renderCompareStatic();
  if (pageId === "metrics") renderMetrics();
}

async function init() {
  try {
    const [overview, dq, reliability, metrics, containment, terrain] = await Promise.all([
      fetchJson("/api/overview"),
      fetchJson("/api/data-quality"),
      fetchJson("/api/reliability"),
      fetchJson("/api/metrics"),
      fetchJson("/api/containment"),
      fetchJson("/api/terrain"),
    ]);
    state.overview = overview;
    state.dq = dq;
    state.reliability = reliability;
    state.metrics = metrics;
    state.containment = containment;
    state.terrain = terrain;

    $("loading-overlay").classList.add("hidden");
    const pill = $("top-data-pill");
    if (overview.is_synthetic) {
      $("synthetic-banner").classList.remove("hidden");
      pill.textContent = "SYNTHETIC DATA";
      pill.className = "pill pill-amber";
    } else {
      pill.textContent = "REAL DATA";
      pill.className = "pill pill-green";
    }

    renderOverview();

    document.querySelectorAll(".nav-btn").forEach(btn => btn.addEventListener("click", () => switchPage(btn.dataset.page)));
    $("mobile-menu-btn").addEventListener("click", () => $("sidebar").classList.toggle("open"));
    $("rel-scenario").addEventListener("change", renderReliability);
    $("bt-step").addEventListener("input", renderBeliefTruth);
    $("fc-scenario").addEventListener("change", renderForecast);
    $("fc-step").addEventListener("input", renderForecast);
    $("sim-play-btn").addEventListener("click", toggleSimPlay);
    $("sim-reset-btn").addEventListener("click", () => { state.simPlaying = false; clearTimeout(state.simTimer); $("sim-play-btn").textContent = "▶ Play"; state.simStep = 0; renderLiveSimFrame(); });
    $("sim-policy").addEventListener("change", () => { state.simStep = 0; renderLiveSimFrame(); });
    $("sim-scrubber").addEventListener("input", (e) => { state.simStep = Number(e.target.value); renderLiveSimFrame(); });
    $("cmp-play-btn").addEventListener("click", toggleComparePlay);
    $("cmp-reset-btn").addEventListener("click", () => { state.cmpPlaying = false; clearTimeout(state.cmpTimer); $("cmp-play-btn").textContent = "▶ Play Paired Replay"; state.cmpStep = 0; renderCompareFrame(); });
  } catch (err) {
    $("loading-overlay").classList.add("hidden");
    $("error-box").classList.remove("hidden");
    $("error-box").textContent = "Failed to load data: " + err.message;
  }
}

document.addEventListener("DOMContentLoaded", init);
