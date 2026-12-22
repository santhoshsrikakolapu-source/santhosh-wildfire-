/* FIRELINE: BLACKOUT — Cinematic Command Centre (100% Offline, Real Telemetry) */
"use strict";

const CHECKPOINTS = [18, 30, 42, 54, 66];
const GRID_SIZE = 64;
const SOURCE_COLORS = {
  DRONE_A: "#10B981",
  DRONE_B: "#FFB547",
  SAT_A: "#35D5FF",
  GROUND_A: "#FF6B25",
};
const PAGE_TITLES = {
  overview: ["Command Centre", "Live wildfire status, tactical intelligence & containment overview"],
  "data-quality": ["Data Quality", "Unit unification, sentinel handling, deduplication & weather leak audit"],
  reliability: ["Sensor Reliability", "Causal multi-factor source scoring & radar profile over time"],
  "belief-truth": ["Belief vs Truth (CAL01)", "Split-screen Bayesian reconstruction vs ground truth"],
  forecast: ["Forecast Explorer", "30-min & 60-min calibrated wildfire spread probabilities"],
  "live-sim": ["Live Simulation", "Multi-agent containment replay, trajectories & cooldown timers"],
  compare: ["Baseline vs Optimised", "Paired 50-seed evaluation from identical initial conditions"],
  metrics: ["Metrics Dashboard", "Leave-one-checkpoint-out Brier, AUC, Log Loss & calibration"],
  method: ["Method & Exports", "Architecture, anti-leakage guarantees, limitations & blind CSVs"],
  wildlife: ["Wildlife & Rescue", "Local image/audio preview, DEMO detection & real fire-risk scoring"],
  emergency: ["Emergency Comms", "Offline-first IndexedDB queue, responder dashboards & SOS"],
  geomap: ["Geo-Intelligence Map", "Optional online Nilgiri map — incidents & sightings are DEMO"],
  reports: ["Reports", "Offline printable PDF Mission Report & CSV/JSON exports"],
};

const state = {
  overview: null, dq: null, reliability: null, metrics: null, containment: null, terrain: null,
  gridCache: {},
  heroLayer: "satellite",
  heroView: { zoom: 1, panX: 0, panY: 0 },
  simView: { zoom: 1, panX: 0, panY: 0 },
  simTimer: null, simPlaying: false, simStep: 0,
  cmpTimer: null, cmpPlaying: false, cmpStep: 0,
  landingRAF: null, landingActive: true,
  soundEnabled: false, audioCtx: null,
  mapLabels: null,
};

const $ = (id) => document.getElementById(id);

function startAmbientFX() {
  const canvas = $("ambient-canvas");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const embers = Array.from({ length: 24 }, () => ({
    x: Math.random(), y: Math.random(),
    r: 0.7 + Math.random() * 1.4,
    vy: 0.00025 + Math.random() * 0.00055,
    vx: (Math.random() - 0.5) * 0.0003,
    a: 0.16 + Math.random() * 0.35,
  }));
  const smokes = Array.from({ length: 5 }, () => ({
    x: Math.random(), y: 0.2 + Math.random() * 0.75,
    r: 120 + Math.random() * 160,
    vx: 0.00008 + Math.random() * 0.00012,
  }));
  const resize = () => { canvas.width = window.innerWidth; canvas.height = window.innerHeight; };
  resize(); window.addEventListener("resize", resize);
  const tick = () => {
    if (document.hidden || document.body.classList.contains("reduce-motion")) {
      requestAnimationFrame(tick);
      return;
    }
    const W = canvas.width, H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    smokes.forEach((s) => {
      s.x += s.vx; if (s.x > 1.25) s.x = -0.25;
      const g = ctx.createRadialGradient(s.x * W, s.y * H, 10, s.x * W, s.y * H, s.r);
      g.addColorStop(0, "rgba(255,107,37,0.035)");
      g.addColorStop(1, "rgba(8,11,16,0)");
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(s.x * W, s.y * H, s.r, 0, Math.PI * 2); ctx.fill();
    });
    embers.forEach((e) => {
      e.y -= e.vy; e.x += e.vx;
      if (e.y < -0.02) { e.y = 1.02; e.x = Math.random(); }
      ctx.fillStyle = `rgba(255,140,60,${e.a})`;
      ctx.beginPath(); ctx.arc(e.x * W, e.y * H, e.r, 0, Math.PI * 2); ctx.fill();
    });
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

/* ================= MAP LABELS FROM ACTUAL TERRAIN & FORECAST ================= */
function computeMapLabels(g30) {
  if (state.mapLabels) return state.mapLabels;
  const fuel = state.terrain.fuel, burnable = state.terrain.burnable;
  const labels = [{ r: 31, c: 31, text: "IGNITION C2015", color: "#FFB547" }];

  // Water channel centroid from actual non-burnable cells
  let wr = 0, wc = 0, wn = 0;
  for (let i = 0; i < burnable.length; i++) {
    if (burnable[i] === 0 && (i % GRID_SIZE) < 30) { wr += (i / GRID_SIZE) | 0; wc += i % GRID_SIZE; wn++; }
  }
  if (wn > 0) labels.push({ r: wr / wn, c: wc / wn, text: "WATER CHANNEL", color: "#7ee4ff" });

  // Top-fuel forest zones in 3 distinct quadrants
  const quads = [
    { name: "FOREST ZONE A", r0: 4, r1: 24, c0: 4, c1: 26 },
    { name: "FOREST ZONE B", r0: 4, r1: 24, c0: 36, c1: 58 },
    { name: "FOREST ZONE C", r0: 40, r1: 59, c0: 6, c1: 28 },
  ];
  quads.forEach((q) => {
    let best = -1, br = (q.r0 + q.r1) / 2, bc = (q.c0 + q.c1) / 2;
    for (let r = q.r0; r <= q.r1; r++) {
      for (let c = q.c0; c <= q.c1; c++) {
        const idx = r * GRID_SIZE + c;
        if (burnable[idx] === 1 && fuel[idx] > best) { best = fuel[idx]; br = r; bc = c; }
      }
    }
    labels.push({ r: br, c: bc, text: q.name, color: "#86efac" });
  });

  // Top-3 distinct forecast risk peaks (REAL model output)
  const p6 = g30.forecast.new_affected_6;
  const peaks = [];
  for (let i = 0; i < p6.length; i++) {
    if (p6[i] > 0.25) peaks.push({ r: (i / GRID_SIZE) | 0, c: i % GRID_SIZE, v: p6[i] });
  }
  peaks.sort((a, b) => b.v - a.v);
  const chosen = [];
  for (const pk of peaks) {
    if (chosen.every((k) => Math.hypot(k.r - pk.r, k.c - pk.c) > 7)) {
      chosen.push(pk);
      if (chosen.length === 3) break;
    }
  }
  chosen.forEach((k, i) => labels.push({ r: k.r, c: k.c, text: `HIGH-RISK 0${i + 1}`, color: "#FF6B25" }));

  state.mapLabels = labels;
  return labels;
}

function attachMapController(canvas, view, onRedraw, readoutEl, fsCardId, fsBtnId, zoomInId, zoomOutId, resetId) {
  const clampPan = () => {
    const maxP = (view.zoom - 1) * canvas.width * 0.55;
    view.panX = Math.max(-maxP, Math.min(maxP, view.panX));
    view.panY = Math.max(-maxP, Math.min(maxP, view.panY));
  };
  const updateReadout = () => {
    if (readoutEl) readoutEl.textContent = `${view.zoom.toFixed(1)}× · Drag to pan`;
  };
  let dragging = false, sx = 0, sy = 0;
  canvas.addEventListener("pointerdown", (e) => {
    dragging = true; sx = e.clientX; sy = e.clientY;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const rect = canvas.getBoundingClientRect();
    view.panX += (e.clientX - sx) * (canvas.width / rect.width);
    view.panY += (e.clientY - sy) * (canvas.height / rect.height);
    sx = e.clientX; sy = e.clientY;
    clampPan(); onRedraw();
  });
  canvas.addEventListener("pointerup", () => { dragging = false; });
  canvas.addEventListener("pointercancel", () => { dragging = false; });
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    view.zoom = Math.max(1, Math.min(4.5, view.zoom * (e.deltaY < 0 ? 1.18 : 0.85)));
    if (view.zoom === 1) { view.panX = 0; view.panY = 0; }
    clampPan(); updateReadout(); onRedraw();
  }, { passive: false });

  $(zoomInId).addEventListener("click", () => { view.zoom = Math.min(4.5, view.zoom * 1.28); clampPan(); updateReadout(); onRedraw(); });
  $(zoomOutId).addEventListener("click", () => { view.zoom = Math.max(1, view.zoom / 1.28); if (view.zoom <= 1.02) { view.zoom = 1; view.panX = 0; view.panY = 0; } clampPan(); updateReadout(); onRedraw(); });
  $(resetId).addEventListener("click", () => { view.zoom = 1; view.panX = 0; view.panY = 0; updateReadout(); onRedraw(); });
  $(fsBtnId).addEventListener("click", () => {
    $(fsCardId).classList.toggle("is-fullscreen");
    onRedraw();
  });
}

function fireIntensityRGB(v) {
  // 5-tier intensity: Low yellow -> Moderate orange -> High bright red -> Extreme deep red
  if (v < 0.25) return [250, 204, 21];
  if (v < 0.50) return [255, 107, 37];
  if (v < 0.78) return [255, 48, 48];
  return [153, 27, 27];
}

function renderSatelliteHeroMap(g) {
  const canvas = $("canvas-hero-map");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const w = canvas.width, h = canvas.height, cw = w / GRID_SIZE, ch = h / GRID_SIZE;
  const view = state.heroView, layer = state.heroLayer;
  const elev = state.terrain.elevation_m, fuel = state.terrain.fuel, burnable = state.terrain.burnable;
  const minE = Math.min(...elev), maxE = Math.max(...elev);
  const pBurn = g.belief.p_burning, pAff = g.belief.p_affected, p6 = g.forecast.new_affected_6, unc = g.belief.uncertainty;

  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = "#080B10"; ctx.fillRect(0, 0, w, h);
  ctx.save();
  ctx.translate(w / 2 + view.panX, h / 2 + view.panY);
  ctx.scale(view.zoom, view.zoom);
  ctx.translate(-w / 2, -h / 2);

  for (let r = 0; r < GRID_SIZE; r++) {
    for (let c = 0; c < GRID_SIZE; c++) {
      const idx = r * GRID_SIZE + c;
      if (burnable[idx] === 0) {
        ctx.fillStyle = "#1a3c78";
      } else if (layer === "terrain") {
        const col = elevColor(elev[idx], minE, maxE);
        ctx.fillStyle = `rgb(${col[0]|0},${col[1]|0},${col[2]|0})`;
      } else if (layer === "uncertainty") {
        const col = cyanColor(unc[idx]);
        ctx.fillStyle = `rgb(${col[0]|0},${col[1]|0},${col[2]|0})`;
      } else if (layer === "forecast") {
        const col = fireColor(p6[idx]);
        ctx.fillStyle = `rgb(${col[0]|0},${col[1]|0},${col[2]|0})`;
      } else if (layer === "fire") {
        const col = fireColor(pAff[idx]);
        ctx.fillStyle = `rgb(${col[0]|0},${col[1]|0},${col[2]|0})`;
      } else {
        // Satellite earth-observatory composite: elevation hillshade + vegetation density
        const en = (elev[idx] - minE) / Math.max(maxE - minE, 1);
        const shade = c > 0 && r > 0 ? Math.max(-12, Math.min(18, (elev[idx] - elev[idx - 1]) * 0.9)) : 0;
        const f = fuel[idx];
        const rr = Math.max(10, Math.min(255, 22 + f * 30 + en * 32 + shade));
        const gg = Math.max(16, Math.min(255, 38 + f * 64 + en * 20 + shade));
        const bb = Math.max(16, Math.min(255, 32 + f * 20 + en * 14 + shade * 0.6));
        ctx.fillStyle = `rgb(${rr|0},${gg|0},${bb|0})`;
      }
      ctx.fillRect(Math.floor(c * cw), Math.floor(r * ch), Math.ceil(cw), Math.ceil(ch));

      // Overlay real fire intensity & burned regions on Satellite / Terrain views
      if (layer === "satellite" || layer === "terrain") {
        if (burnable[idx] === 1 && pBurn[idx] > 0.18) {
          const fc = fireIntensityRGB(pBurn[idx]);
          ctx.fillStyle = `rgba(${fc[0]},${fc[1]},${fc[2]},${Math.min(0.95, 0.45 + pBurn[idx] * 0.5)})`;
          ctx.fillRect(c * cw, r * ch, Math.ceil(cw), Math.ceil(ch));
          if (pBurn[idx] > 0.72) {
            ctx.fillStyle = "rgba(255,107,37,0.32)";
            ctx.fillRect(c * cw - 1, r * ch - 1, cw + 2, ch + 2);
          }
        } else if (burnable[idx] === 1 && pAff[idx] > 0.52) {
          ctx.fillStyle = "rgba(42,46,53,0.82)";
          ctx.fillRect(c * cw, r * ch, Math.ceil(cw), Math.ceil(ch));
        }
      }
    }
  }

  if ($("hero-opt-risk").checked) drawRiskContours(ctx, pAff, w, h, 0.45, "rgba(255,48,48,0.85)");
  if ($("hero-opt-pred").checked) drawRiskContours(ctx, p6, w, h, 0.25, "rgba(255,181,71,0.92)");
  if ($("hero-opt-wind").checked) drawWindField(ctx, g.summary.weather_summary, w, h);

  if ($("hero-opt-units").checked) {
    const units = state.containment.replay.optimised[0].units;
    units.forEach((u) => {
      const ux = (u.col + 0.5) * cw, uy = (u.row + 0.5) * ch;
      ctx.beginPath(); ctx.arc(ux, uy, 8 / Math.sqrt(view.zoom), 0, Math.PI * 2);
      ctx.fillStyle = "rgba(53,213,255,0.22)"; ctx.fill();
      ctx.beginPath(); ctx.arc(ux, uy, 4.4 / Math.sqrt(view.zoom), 0, Math.PI * 2);
      ctx.fillStyle = "#35D5FF"; ctx.fill();
      ctx.strokeStyle = "#080B10"; ctx.lineWidth = 1.4 / view.zoom; ctx.stroke();
    });
  }

  if ($("hero-opt-labels").checked) {
    const labels = computeMapLabels(g);
    ctx.font = `bold ${Math.max(7.5, 9.5 / Math.sqrt(view.zoom))}px ui-monospace, monospace`;
    ctx.textAlign = "center";
    labels.forEach((lb) => {
      const lx = (lb.c + 0.5) * cw, ly = (lb.r + 0.5) * ch;
      const tw = ctx.measureText(lb.text).width + 8;
      ctx.fillStyle = "rgba(8,11,16,0.78)";
      ctx.fillRect(lx - tw / 2, ly - 10, tw, 13);
      ctx.fillStyle = lb.color;
      ctx.fillText(lb.text, lx, ly - 0.5);
    });
    ctx.textAlign = "left";
  }

  ctx.restore();
  $("hero-hud-layer").textContent = "VIEW: " + layer.toUpperCase();
  $("hero-hud-wind").textContent = `WIND: ${g.summary.weather_summary.wind_speed_ms} m/s @ ${g.summary.weather_summary.wind_dir_deg}°`;
  const cb = $("hero-colorbar");
  const barMeta = {
    satellite: ["fire-bar", ["Low (Yel)", "Mod (Org) → High (Red) → Ext", "Burned (Blk)"]],
    terrain: ["elev-bar", ["Low", "Terrain Elevation Relief (m)", "High"]],
    fire: ["fire-bar", ["0.0", "Risk / Affected Probability", "1.0"]],
    forecast: ["fire-bar", ["0%", "Predicted Ignition Prob (+60m)", "100%"]],
    uncertainty: ["cyan-bar", ["0.0", "Confident → Uncertain (Entropy)", "1.0"]],
  }[layer];
  cb.className = "colorbar " + barMeta[0];
  cb.innerHTML = barMeta[1].map((t) => `<span>${t}</span>`).join("");
}

/* ================= OPTIONAL WEBAUDIO SOUND ENGINE (OFF BY DEFAULT) ================= */
function playTone(freq = 520, dur = 0.055, type = "sine", vol = 0.035) {
  if (!state.soundEnabled) return;
  try {
    if (!state.audioCtx) state.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const ctx = state.audioCtx;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, ctx.currentTime);
    gain.gain.setValueAtTime(vol, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur);
    osc.connect(gain); gain.connect(ctx.destination);
    osc.start(); osc.stop(ctx.currentTime + dur);
  } catch (_) {}
}

function toast(msg, kind = "info") {
  const box = $("toast-container");
  if (!box) return;
  const el = document.createElement("div");
  el.className = "toast" + (kind === "fire" ? " fire" : "");
  el.textContent = msg;
  box.appendChild(el);
  setTimeout(() => { el.style.opacity = "0"; el.style.transition = "opacity 0.3s ease"; setTimeout(() => el.remove(), 320); }, 2600);
}

/* ================= LIGHTWEIGHT CINEMATIC LANDING CANVAS ================= */
function startLandingFX() {
  const canvas = $("landing-canvas");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const embers = Array.from({ length: 58 }, () => ({
    x: Math.random(), y: Math.random(),
    r: 0.9 + Math.random() * 2.2,
    vy: 0.0006 + Math.random() * 0.0018,
    vx: (Math.random() - 0.5) * 0.0009,
    a: 0.25 + Math.random() * 0.65,
    hue: Math.random() < 0.6 ? "#FF6B25" : "#FFB547",
  }));
  const smokes = Array.from({ length: 10 }, () => ({
    x: Math.random(), y: 0.15 + Math.random() * 0.85,
    r: 90 + Math.random() * 140,
    vx: 0.00018 + Math.random() * 0.00028,
    a: 0.03 + Math.random() * 0.04,
  }));
  let angle = 0;

  function resize() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
  }
  resize();
  window.addEventListener("resize", resize);

  function frame() {
    if (!state.landingActive) return;
    const W = canvas.width, H = canvas.height;
    ctx.clearRect(0, 0, W, H);

    // Subtle dark base + fire horizon glow
    const bg = ctx.createRadialGradient(W * 0.5, H * 0.72, 20, W * 0.5, H * 0.55, Math.max(W, H) * 0.75);
    bg.addColorStop(0, "rgba(255, 107, 37, 0.18)");
    bg.addColorStop(0.45, "rgba(17, 24, 32, 0.95)");
    bg.addColorStop(1, "#080B10");
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);

    // Animated coordinate grid
    ctx.strokeStyle = "rgba(53, 213, 255, 0.065)";
    ctx.lineWidth = 1;
    const step = 64;
    const drift = (angle * 8) % step;
    for (let x = -step; x < W + step; x += step) {
      ctx.beginPath(); ctx.moveTo(x + drift, 0); ctx.lineTo(x + drift, H); ctx.stroke();
    }
    for (let y = 0; y < H; y += step) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
    }

    // Radar sweep
    const cx = W * 0.5, cy = H * 0.5;
    const rad = Math.min(W, H) * 0.42;
    ctx.strokeStyle = "rgba(53, 213, 255, 0.14)";
    [0.35, 0.65, 1].forEach((f) => { ctx.beginPath(); ctx.arc(cx, cy, rad * f, 0, Math.PI * 2); ctx.stroke(); });
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);
    const sweep = ctx.createLinearGradient(0, 0, rad, 0);
    sweep.addColorStop(0, "rgba(53,213,255,0.20)");
    sweep.addColorStop(1, "rgba(53,213,255,0.01)");
    ctx.fillStyle = sweep;
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, rad, -0.28, 0); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = "rgba(53,213,255,0.45)";
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(rad, 0); ctx.stroke();
    ctx.restore();

    // Slowly moving atmospheric smoke
    smokes.forEach((s) => {
      s.x += s.vx; if (s.x > 1.2) s.x = -0.2;
      const g = ctx.createRadialGradient(s.x * W, s.y * H, 10, s.x * W, s.y * H, s.r);
      g.addColorStop(0, `rgba(255,107,37,${s.a})`);
      g.addColorStop(1, "rgba(8,11,16,0)");
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(s.x * W, s.y * H, s.r, 0, Math.PI * 2); ctx.fill();
    });

    // Floating glowing embers
    embers.forEach((e) => {
      e.y -= e.vy; e.x += e.vx + Math.sin(angle * 2 + e.y * 12) * 0.00025;
      if (e.y < -0.05) { e.y = 1.05; e.x = Math.random(); }
      ctx.globalAlpha = e.a;
      ctx.fillStyle = e.hue;
      ctx.beginPath(); ctx.arc(e.x * W, e.y * H, e.r, 0, Math.PI * 2); ctx.fill();
    });
    ctx.globalAlpha = 1;

    angle += 0.0085;
    state.landingRAF = requestAnimationFrame(frame);
  }
  state.landingRAF = requestAnimationFrame(frame);
}

function dismissLanding() {
  state.landingActive = false;
  if (state.landingRAF) cancelAnimationFrame(state.landingRAF);
  const ov = $("landing-overlay");
  if (ov) ov.classList.add("exiting");
  playTone(620, 0.09, "triangle", 0.04);
  toast("Command Centre online — causal telemetry verified.");
}

/* ================= DATA & HELPERS ================= */
async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} on ${url}`);
  return res.json();
}
async function loadGrid(scen, step) {
  const key = `${scen}_${step}`;
  if (!state.gridCache[key]) state.gridCache[key] = await fetchJson(`/api/grid/${scen}/${step}`);
  return state.gridCache[key];
}

function animateCounter(el, target, suffix = "", decimals = 0, duration = 650) {
  if (!el || isNaN(target)) return;
  const start = performance.now();
  const step = (now) => {
    const p = Math.min(1, (now - start) / duration);
    const eased = 1 - Math.pow(1 - p, 3);
    el.textContent = (target * eased).toFixed(decimals) + suffix;
    if (p < 1) requestAnimationFrame(step);
    else el.textContent = Number(target).toFixed(decimals) + suffix;
  };
  requestAnimationFrame(step);
}

function showTooltip(evt, html) {
  const tip = $("tooltip");
  tip.innerHTML = html;
  tip.classList.remove("hidden");
  tip.style.left = Math.min(window.innerWidth - 265, evt.clientX + 14) + "px";
  tip.style.top = Math.min(window.innerHeight - 120, evt.clientY + 14) + "px";
}
function hideTooltip() { $("tooltip").classList.add("hidden"); }

/* ================= COLORMAPS ================= */
function fireColor(v) {
  const x = Math.max(0, Math.min(1, v));
  if (x < 0.015) return [12, 17, 25];
  if (x < 0.35) { const t = x / 0.35; return [12 + t * 175, 17 + t * 65, 25 - t * 10]; }
  if (x < 0.72) { const t = (x - 0.35) / 0.37; return [187 + t * 68, 82 + t * 25, 15 + t * 22]; }
  const t = (x - 0.72) / 0.28;
  return [255, 107 + t * 112, 37 + t * 48];
}
function cyanColor(v) {
  const x = Math.max(0, Math.min(1, v));
  if (x < 0.015) return [12, 17, 25];
  return [12 + x * 41, 17 + x * 196, 25 + x * 230];
}
function elevColor(v, minV, maxV) {
  const x = Math.max(0, Math.min(1, (v - minV) / Math.max(maxV - minV, 1)));
  return [18 + x * 200, 44 + x * 165, 76 + (1 - x) * 60];
}
function fuelColor(v) {
  const x = Math.max(0, Math.min(1, v));
  return [18 + x * 90, 32 + x * 185, 28 + x * 45];
}

function drawRiskContours(ctx, values, w, h, thresh = 0.35, color = "rgba(53,213,255,0.85)") {
  const cw = w / GRID_SIZE, ch = h / GRID_SIZE;
  ctx.fillStyle = color;
  for (let r = 1; r < GRID_SIZE - 1; r++) {
    for (let c = 1; c < GRID_SIZE - 1; c++) {
      const idx = r * GRID_SIZE + c;
      if (values[idx] >= thresh) {
        if (values[idx - 1] < thresh || values[idx + 1] < thresh || values[idx - GRID_SIZE] < thresh || values[idx + GRID_SIZE] < thresh) {
          ctx.fillRect(c * cw, r * ch, Math.max(1.5, cw * 0.45), Math.max(1.5, ch * 0.45));
        }
      }
    }
  }
}

function drawWindField(ctx, wind, w, h) {
  if (!wind) return;
  const rad = (wind.wind_dir_deg * Math.PI) / 180;
  const dx = Math.sin(rad), dy = -Math.cos(rad);
  ctx.strokeStyle = "rgba(53,213,255,0.42)";
  ctx.lineWidth = 1.2;
  for (let gx = 48; gx < w - 20; gx += 64) {
    for (let gy = 48; gy < h - 20; gy += 64) {
      ctx.beginPath();
      ctx.moveTo(gx - dx * 9, gy - dy * 9);
      ctx.lineTo(gx + dx * 9, gy + dy * 9);
      ctx.stroke();
      ctx.fillStyle = "rgba(53,213,255,0.7)";
      ctx.beginPath(); ctx.arc(gx + dx * 9, gy + dy * 9, 1.8, 0, Math.PI * 2); ctx.fill();
    }
  }
}

function drawGridHeatmap(canvas, values, opts = {}) {
  if (!canvas || !values) return;
  const ctx = canvas.getContext("2d");
  const w = canvas.width, h = canvas.height;
  const cw = w / GRID_SIZE, ch = h / GRID_SIZE;
  const burnable = state.terrain ? state.terrain.burnable : null;
  const mode = opts.mode || "fire";

  let minV = 0, maxV = 1;
  if (mode === "elevation") { minV = Math.min(...values); maxV = Math.max(...values); }

  ctx.clearRect(0, 0, w, h);
  for (let r = 0; r < GRID_SIZE; r++) {
    for (let c = 0; c < GRID_SIZE; c++) {
      const idx = r * GRID_SIZE + c;
      if (burnable && burnable[idx] === 0) {
        ctx.fillStyle = "#16356b";
      } else if (mode === "truth") {
        const tv = values[idx];
        ctx.fillStyle = tv === 2 ? "#FF3030" : tv === 1 ? "#6b7280" : "#0D131B";
      } else {
        const col = mode === "cyan" ? cyanColor(values[idx])
          : mode === "elevation" ? elevColor(values[idx], minV, maxV)
          : mode === "fuel" ? fuelColor(values[idx])
          : fireColor(values[idx]);
        ctx.fillStyle = `rgb(${col[0]|0},${col[1]|0},${col[2]|0})`;
      }
      ctx.fillRect(Math.floor(c * cw), Math.floor(r * ch), Math.ceil(cw), Math.ceil(ch));
    }
  }

  if (opts.contours) drawRiskContours(ctx, values, w, h, 0.35, "rgba(255,181,71,0.88)");
  if (opts.windField && opts.wind) drawWindField(ctx, opts.wind, w, h);
  if (opts.units) {
    opts.units.forEach((u) => {
      const ux = (u.col + 0.5) * cw, uy = (u.row + 0.5) * ch;
      ctx.beginPath(); ctx.arc(ux, uy, 8, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(53,213,255,0.22)"; ctx.fill();
      ctx.beginPath(); ctx.arc(ux, uy, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = "#35D5FF"; ctx.fill();
      ctx.strokeStyle = "#080B10"; ctx.lineWidth = 1.4; ctx.stroke();
    });
  }

  canvas.onmousemove = (evt) => {
    const rect = canvas.getBoundingClientRect();
    const c = Math.floor(((evt.clientX - rect.left) / rect.width) * GRID_SIZE);
    const r = Math.floor(((evt.clientY - rect.top) / rect.height) * GRID_SIZE);
    if (r < 0 || r >= GRID_SIZE || c < 0 || c >= GRID_SIZE) return hideTooltip();
    const idx = r * GRID_SIZE + c;
    const cid = "C" + String(idx).padStart(4, "0");
    const nb = burnable && burnable[idx] === 0 ? " <span style='color:#35D5FF'>(non-burnable)</span>" : "";
    showTooltip(evt, `<b>${cid}</b> [r${r}, c${c}]${nb}<br>value: ${Number(values[idx]).toFixed(3)}`);
  };
  canvas.onmouseleave = hideTooltip;
}

function drawSimFrame(canvas, frame, opts = {}) {
  if (!canvas || !frame) return;
  const ctx = canvas.getContext("2d");
  const w = canvas.width, h = canvas.height;
  const cw = w / GRID_SIZE, ch = h / GRID_SIZE;
  const burnable = state.terrain ? state.terrain.burnable : null;
  const view = opts.view || { zoom: 1, panX: 0, panY: 0 };

  ctx.fillStyle = "#080B10";
  ctx.fillRect(0, 0, w, h);
  ctx.save();
  ctx.translate(w / 2 + view.panX, h / 2 + view.panY);
  ctx.scale(view.zoom, view.zoom);
  ctx.translate(-w / 2, -h / 2);

  // Subtle satellite base terrain
  if (state.terrain) {
    const fuel = state.terrain.fuel;
    for (let i = 0; i < fuel.length; i++) {
      const r = (i / GRID_SIZE) | 0, c = i % GRID_SIZE;
      if (burnable[i] === 0) ctx.fillStyle = "#1a3c78";
      else {
        const g = Math.floor(24 + fuel[i] * 32);
        ctx.fillStyle = `rgb(15,${g},22)`;
      }
      ctx.fillRect(c * cw, r * ch, Math.ceil(cw), Math.ceil(ch));
    }
  }

  ctx.fillStyle = "#323741";
  for (const idx of frame.burnt_cells || []) {
    ctx.fillRect((idx % GRID_SIZE) * cw, ((idx / GRID_SIZE) | 0) * ch, Math.ceil(cw), Math.ceil(ch));
  }
  for (const idx of frame.burning_cells || []) {
    const r = (idx / GRID_SIZE) | 0, c = idx % GRID_SIZE;
    ctx.fillStyle = "#FF3030";
    ctx.fillRect(c * cw, r * ch, Math.ceil(cw), Math.ceil(ch));
    ctx.fillStyle = "rgba(255,181,71,0.55)";
    ctx.fillRect(c * cw + cw * 0.25, r * ch + ch * 0.25, cw * 0.5, ch * 0.5);
  }

  // Animated movement trails from earlier simulation steps
  if (opts.historyFrames && opts.historyFrames.length > 1) {
    const unitIds = (frame.units || []).map((u) => u.unit_id);
    unitIds.forEach((uid) => {
      ctx.strokeStyle = "rgba(53,213,255,0.34)";
      ctx.lineWidth = 1.6 / Math.sqrt(view.zoom);
      ctx.beginPath();
      let started = false;
      opts.historyFrames.forEach((hf) => {
        const uu = (hf.units || []).find((x) => x.unit_id === uid);
        if (uu) {
          const px = (uu.col + 0.5) * cw, py = (uu.row + 0.5) * ch;
          if (!started) { ctx.moveTo(px, py); started = true; } else ctx.lineTo(px, py);
        }
      });
      ctx.stroke();
    });
  }

  for (const u of frame.units || []) {
    const ux = (u.col + 0.5) * cw, uy = (u.row + 0.5) * ch;
    if (u.target_r !== null && u.target_c !== null) {
      ctx.strokeStyle = u.status === "cooldown" ? "rgba(255,181,71,0.42)" : "rgba(53,213,255,0.62)";
      ctx.lineWidth = 1.3 / Math.sqrt(view.zoom); ctx.setLineDash([4, 3]);
      ctx.beginPath(); ctx.moveTo(ux, uy);
      ctx.lineTo((u.target_c + 0.5) * cw, (u.target_r + 0.5) * ch);
      ctx.stroke(); ctx.setLineDash([]);
    }
    const isCD = u.status === "cooldown", isSup = u.status === "suppressing", isDep = u.status === "depleted";
    const baseCol = isCD ? "#FFB547" : isSup ? "#10B981" : isDep ? "#64748b" : "#35D5FF";
    const sz = 5.6 / Math.sqrt(view.zoom);
    ctx.beginPath(); ctx.arc(ux, uy, sz * 1.9, 0, Math.PI * 2);
    ctx.fillStyle = baseCol + "33"; ctx.fill();
    ctx.fillStyle = baseCol;
    if (isCD) {
      ctx.beginPath(); ctx.moveTo(ux, uy - sz); ctx.lineTo(ux + sz, uy); ctx.lineTo(ux, uy + sz); ctx.lineTo(ux - sz, uy); ctx.closePath(); ctx.fill();
    } else {
      ctx.beginPath(); ctx.arc(ux, uy, sz, 0, Math.PI * 2); ctx.fill();
    }
    ctx.strokeStyle = "#080B10"; ctx.lineWidth = 1.4 / view.zoom; ctx.stroke();
  }
  ctx.restore();
}

/* ================= PAGE RENDERERS ================= */
async function renderHeroMap() {
  const g = await loadGrid("CAL01", 30);
  renderSatelliteHeroMap(g);
}

async function renderOverview() {
  const o = state.overview, hm = o.headline_metrics, cmp = state.containment.comparison;
  const g30 = await loadGrid("CAL01", 30);
  const w = g30.summary.weather_summary;
  const threat = g30.summary.expected_burning_cells > 20 ? "ELEVATED" : "MODERATE";
  $("threat-pill").textContent = `THREAT: ${threat}`;
  $("threat-pill").classList.remove("hidden");
  $("ov-threat-title").textContent = `ACTIVE WILDFIRE MONITORING — THREAT ${threat} (CAL01)`;
  $("ov-threat-sub").textContent = `Expected active burning: ${g30.summary.expected_burning_cells} cells · Affected: ${g30.summary.expected_affected_cells} ha · Wind ${w.wind_speed_ms} m/s @ ${w.wind_dir_deg}°`;

  const kpis = [
    ["+60m Forecast AUC", hm.new_affected_6_auc, "", 4, "CAL01 LOCO out-of-fold", "fire"],
    ["+60m Brier Score", hm.new_affected_6_brier, "", 4, "Calibrated probability error", ""],
    ["Containment Gain", hm.containment_improvement_pct, "%", 2, `95% CI [${hm.containment_ci_95[0]}%, ${hm.containment_ci_95[1]}%]`, "green"],
    ["Burned Area (Opt)", state.containment.optimised.mean_burned_area_ha, " ha", 1, `vs ${state.containment.baseline.mean_burned_area_ha} ha baseline`, "fire"],
    ["Active Units", state.terrain.resources.length, "", 0, "Autonomous containment fleet", ""],
    ["Paired W-T-L", null, hm.wins_ties_losses, 0, "Optimised vs Nearest-Fire", "green"],
  ];
  $("overview-kpis").innerHTML = kpis.map(([l, v, s, d, sub, cls], i) =>
    `<div class="kpi-card ${cls}"><div class="kpi-label">${l}</div><div class="kpi-value" id="ov-kpi-${i}">${v === null ? s : "0"}</div><div class="kpi-sub">${sub}</div></div>`
  ).join("");
  kpis.forEach(([, v, s, d], i) => { if (v !== null) animateCounter($("ov-kpi-" + i), v, s, d); });

  $("ov-env-grid").innerHTML = [
    ["WIND SPEED", `${w.wind_speed_ms} m/s`],
    ["WIND BEARING", `${w.wind_dir_deg}°`],
    ["TEMPERATURE", `${w.temp_c} °C`],
    ["REL. HUMIDITY", `${w.rel_humidity_pct}%`],
  ].map(([l, v]) => `<div class="env-tile"><div class="env-label">${l}</div><div class="env-val">${v}</div></div>`).join("");

  const winPct = Math.round((cmp.wins / Math.max(state.containment.n_eval_seeds, 1)) * 100);
  const resPct = Math.round((state.containment.optimised.mean_resources_used / 116) * 100);
  $("ov-readiness").innerHTML = `
    <div class="progress-row"><div class="progress-head"><span>Win Rate vs Baseline (50 Seeds)</span><strong>${winPct}%</strong></div><div class="progress-track"><div class="progress-fill green" style="width:${winPct}%"></div></div></div>
    <div class="progress-row"><div class="progress-head"><span>Propagation Model AUC (+60m)</span><strong>${Math.round(hm.new_affected_6_auc * 100)}%</strong></div><div class="progress-track"><div class="progress-fill" style="width:${Math.round(hm.new_affected_6_auc * 100)}%"></div></div></div>
    <div class="progress-row"><div class="progress-head"><span>Avg Fleet Resource Utilization</span><strong>${resPct}%</strong></div><div class="progress-track"><div class="progress-fill cyan" style="width:${resPct}%"></div></div></div>
  `;

  $("overview-scenarios").innerHTML = `<table><thead><tr><th>Scenario</th><th>Role</th><th>Labelled</th><th>Ignition</th></tr></thead><tbody>` +
    o.scenarios.map((s) => `<tr><td><strong>${s.scenario_id}</strong></td><td>${s.role}</td><td>${s.labelled ? "Yes" : "No"}</td><td><code>${s.ignition_cell}</code></td></tr>`).join("") + `</tbody></table>`;
  $("overview-exports").innerHTML = o.exports.map((f) => `<a class="btn primary" href="/api/exports/${f}" download>↓ ${f}</a>`).join("");
  await renderHeroMap();
}

function renderDataQuality() {
  const dq = state.dq, t = dq.totals;
  $("dq-kpis").innerHTML = [
    ["Sentinels (-999→NaN)", t.sentinels_replaced, "Replaced before unit conversion", "fire"],
    ["Unit Conversions", t.unit_conversions, "pct→frac, km/h→m/s, ft→m", ""],
    ["Wind Wrapped (mod 360)", t.wind_dir_wrapped, "Normalized to [0, 360)", ""],
    ["Duplicates Removed", t.duplicates_removed, "Cells + thermal/weather packets", "green"],
    ["Deferred Thermal NaN", t.deferred_missing_thermal, "Imputed strictly post-gate", ""],
  ].map(([l, v, s, c]) => `<div class="kpi-card ${c}"><div class="kpi-label">${l}</div><div class="kpi-value">${v}</div><div class="kpi-sub">${s}</div></div>`).join("");

  const wa = dq.weather_reference_audit;
  $("dq-weather-audit").innerHTML = `<h3><span class="accent-bar orange"></span> Reference Weather Leak Audit <span class="pill ${wa.safe_for_forecasting ? "pill-green" : "pill-red"}">${wa.safe_for_forecasting ? "SAFE" : "FUTURE VALUES BLOCKED"}</span></h3>
    <p class="muted" style="margin:0;">File: <code>${wa.file}</code> · Step range: <strong>${wa.min_step}–${wa.max_step}</strong> (earliest checkpoint: ${wa.earliest_checkpoint})<br>${wa.policy}</p>`;

  const rows = [];
  for (const [tbl, fix] of Object.entries(dq.fixes)) {
    for (const [k, v] of Object.entries(fix)) rows.push(`<tr><td><code>${tbl}</code></td><td>${k}</td><td><strong>${v}</strong></td></tr>`);
  }
  $("dq-fixes-table").innerHTML = `<table><thead><tr><th>Table</th><th>Metric</th><th>Count</th></tr></thead><tbody>${rows.join("")}</tbody></table>`;
  $("dq-files-table").innerHTML = `<table><thead><tr><th>File</th><th>Rows</th><th>Cols</th></tr></thead><tbody>` +
    dq.files_loaded.map((f) => `<tr><td><code>${f.file}</code></td><td>${f.rows}</td><td>${f.columns.length}</td></tr>`).join("") + `</tbody></table>`;
  $("dq-notes").innerHTML = dq.notes.map((n) => `<li>${n}</li>`).join("");

  // Horizontal bar chart of data cleaning fixes
  const c = $("dq-fixes-chart");
  if (c) {
    const ctx = c.getContext("2d"), W = c.width, H = c.height;
    ctx.clearRect(0, 0, W, H); ctx.fillStyle = "#090D13"; ctx.fillRect(0, 0, W, H);
    const items = [
      ["Unit Conversions", t.unit_conversions, "#35D5FF"],
      ["Sentinels (-999→NaN)", t.sentinels_replaced, "#FF6B25"],
      ["Deferred Thermal NaN", t.deferred_missing_thermal, "#FFB547"],
      ["Wind Wrapped (mod 360)", t.wind_dir_wrapped, "#10B981"],
      ["Duplicates Removed", t.duplicates_removed, "#FF3030"],
    ];
    const maxV = Math.max(...items.map((x) => x[1]), 1);
    const padL = 175, padR = 64, rowH = 34;
    ctx.font = "11px ui-monospace, monospace";
    items.forEach(([lbl, val, col], i) => {
      const y = 26 + i * rowH;
      ctx.fillStyle = "#8B9BB4"; ctx.fillText(lbl, 14, y + 14);
      const bw = (val / maxV) * (W - padL - padR);
      ctx.fillStyle = col + "30"; ctx.fillRect(padL, y, W - padL - padR, 18);
      ctx.fillStyle = col; ctx.fillRect(padL, y, Math.max(4, bw), 18);
      ctx.fillStyle = "#F5F7FA"; ctx.fillText(String(val), padL + bw + 8, y + 13);
    });
  }
}

function drawReliabilityRadar(last) {
  const canvas = $("rel-radar");
  if (!canvas || !last) return;
  const ctx = canvas.getContext("2d");
  const W = canvas.width, H = canvas.height, cx = W / 2, cy = H / 2 + 6, R = Math.min(W, H) * 0.34;
  ctx.clearRect(0, 0, W, H); ctx.fillStyle = "#090D13"; ctx.fillRect(0, 0, W, H);
  const axes = [
    ["neighbour_agreement", "Neighbour"],
    ["cross_source_agreement", "Cross-Src"],
    ["physical_plausibility", "Physics"],
    ["latency_score", "Latency"],
    ["cal01_truth_score", "CAL01"],
  ];
  // Rings
  ctx.strokeStyle = "rgba(53,213,255,0.16)"; ctx.lineWidth = 1;
  [0.25, 0.5, 0.75, 1].forEach((f) => {
    ctx.beginPath();
    axes.forEach((_, i) => {
      const a = -Math.PI / 2 + (i * 2 * Math.PI) / axes.length;
      const x = cx + Math.cos(a) * R * f, y = cy + Math.sin(a) * R * f;
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    });
    ctx.closePath(); ctx.stroke();
  });
  ctx.font = "10.5px ui-monospace, monospace"; ctx.fillStyle = "#8B9BB4"; ctx.textAlign = "center";
  axes.forEach(([, lbl], i) => {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / axes.length;
    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R); ctx.stroke();
    ctx.fillText(lbl, cx + Math.cos(a) * (R + 22), cy + Math.sin(a) * (R + 20) + 3);
  });
  // Source polygons
  Object.keys(SOURCE_COLORS).forEach((src) => {
    const d = last.sources[src];
    if (!d) return;
    ctx.strokeStyle = SOURCE_COLORS[src]; ctx.lineWidth = 2;
    ctx.fillStyle = SOURCE_COLORS[src] + "22";
    ctx.beginPath();
    axes.forEach(([k], i) => {
      const a = -Math.PI / 2 + (i * 2 * Math.PI) / axes.length;
      const r = R * (d[k] || 0);
      const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    });
    ctx.closePath(); ctx.fill(); ctx.stroke();
  });
}

function renderReliability() {
  const scen = $("rel-scenario").value;
  const tl = state.reliability.timelines[scen] || [];
  const last = tl[tl.length - 1];
  const srcs = Object.keys(SOURCE_COLORS);

  if (last) {
    $("rel-status-cards").innerHTML = srcs.map((s) => {
      const d = last.sources[s];
      return `<div class="kpi-card"><div class="kpi-label"><span class="pulse-dot cyan" style="background:${SOURCE_COLORS[s]};margin-right:6px;"></span>${s}</div><div class="kpi-value" style="color:${SOURCE_COLORS[s]}">${(d.reliability * 100).toFixed(1)}%</div><div class="kpi-sub">Latency: ${d.mean_latency_steps} steps · ${d.packet_count} pkts</div></div>`;
    }).join("");
  }

  const canvas = $("rel-chart"), ctx = canvas.getContext("2d");
  const W = canvas.width, H = canvas.height, pad = { l: 44, r: 18, t: 20, b: 34 };
  ctx.clearRect(0, 0, W, H); ctx.fillStyle = "#090D13"; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = "rgba(53,213,255,0.10)"; ctx.lineWidth = 1;
  ctx.font = "11px ui-monospace, monospace"; ctx.fillStyle = "#8B9BB4";
  for (let y = 0; y <= 1.01; y += 0.2) {
    const py = pad.t + (1 - y) * (H - pad.t - pad.b);
    ctx.beginPath(); ctx.moveTo(pad.l, py); ctx.lineTo(W - pad.r, py); ctx.stroke();
    ctx.fillText(y.toFixed(1), 8, py + 4);
  }
  const steps = tl.map((d) => d.step);
  const xPos = (i) => pad.l + (i / Math.max(steps.length - 1, 1)) * (W - pad.l - pad.r);
  steps.forEach((s, i) => ctx.fillText("t" + s, xPos(i) - 8, H - 12));

  for (const src of srcs) {
    ctx.strokeStyle = SOURCE_COLORS[src]; ctx.lineWidth = 2.5;
    ctx.beginPath();
    tl.forEach((pt, i) => {
      const val = pt.sources[src] ? pt.sources[src].reliability : 0.5;
      const px = xPos(i), py = pad.t + (1 - val) * (H - pad.t - pad.b);
      i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
    });
    ctx.stroke();
    tl.forEach((pt, i) => {
      const val = pt.sources[src] ? pt.sources[src].reliability : 0.5;
      ctx.fillStyle = SOURCE_COLORS[src];
      ctx.beginPath(); ctx.arc(xPos(i), pad.t + (1 - val) * (H - pad.t - pad.b), 3.4, 0, Math.PI * 2); ctx.fill();
    });
  }
  $("rel-legend").innerHTML = srcs.map((s) => `<span class="leg"><i style="background:${SOURCE_COLORS[s]}"></i>${s}</span>`).join("");
  drawReliabilityRadar(last);

  if (last) {
    $("rel-table").innerHTML = `<table><thead><tr><th>Source</th><th>Reliability</th><th>Neighbour</th><th>Cross-Src</th><th>Physics</th><th>Latency</th><th>CAL01 Truth</th><th>Avg Lat</th><th>Packets</th></tr></thead><tbody>` +
      srcs.map((s) => {
        const d = last.sources[s];
        return `<tr><td><strong style="color:${SOURCE_COLORS[s]}">${s}</strong></td><td><strong>${d.reliability.toFixed(3)}</strong></td><td>${d.neighbour_agreement.toFixed(3)}</td><td>${d.cross_source_agreement.toFixed(3)}</td><td>${d.physical_plausibility.toFixed(3)}</td><td>${d.latency_score.toFixed(3)}</td><td>${d.cal01_truth_score.toFixed(3)}</td><td>${d.mean_latency_steps}</td><td>${d.packet_count}</td></tr>`;
      }).join("") + `</tbody></table>`;
  }
}

function drawSplitBeliefTruth(g, truthComp) {
  const canvas = $("canvas-bt-split");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const w = canvas.width, h = canvas.height;
  const cw = w / GRID_SIZE, ch = h / GRID_SIZE;
  const splitX = Math.round((Number($("bt-split-slider").value) / 100) * w);
  const burnable = state.terrain ? state.terrain.burnable : null;

  for (let r = 0; r < GRID_SIZE; r++) {
    for (let c = 0; c < GRID_SIZE; c++) {
      const idx = r * GRID_SIZE + c;
      const px = c * cw, py = r * ch;
      if (burnable && burnable[idx] === 0) {
        ctx.fillStyle = "#16356b";
      } else if (px < splitX) {
        const col = fireColor(g.belief.p_affected[idx]);
        ctx.fillStyle = `rgb(${col[0]|0},${col[1]|0},${col[2]|0})`;
      } else {
        const tv = truthComp[idx];
        ctx.fillStyle = tv === 2 ? "#FF3030" : tv === 1 ? "#6b7280" : "#0D131B";
      }
      ctx.fillRect(Math.floor(px), Math.floor(py), Math.ceil(cw), Math.ceil(ch));
    }
  }
  ctx.strokeStyle = "#35D5FF"; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(splitX, 0); ctx.lineTo(splitX, h); ctx.stroke();
  ctx.fillStyle = "rgba(8,11,16,0.82)";
  ctx.fillRect(8, 8, 128, 22); ctx.fillRect(w - 118, 8, 110, 22);
  ctx.font = "bold 10px ui-monospace, monospace";
  ctx.fillStyle = "#FFB547"; ctx.fillText("BAYESIAN BELIEF", 16, 22);
  ctx.fillStyle = "#FF6B25"; ctx.fillText("CAL01 TRUTH", w - 108, 22);
}

async function renderBeliefTruth() {
  const step = CHECKPOINTS[Number($("bt-step").value)];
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
  const truthComp = g.truth.affected_now.map((a, i) => g.truth.burning_now[i] === 1 ? 2 : (a === 1 ? 1 : 0));
  drawSplitBeliefTruth(g, truthComp);
  drawGridHeatmap($("canvas-bt-belief"), g.belief.p_affected, { mode: "fire", wind: s.weather_summary, windField: true });
  drawGridHeatmap($("canvas-bt-uncert"), g.belief.uncertainty, { mode: "cyan" });
  drawGridHeatmap($("canvas-bt-truth"), truthComp, { mode: "truth" });
}

async function renderForecast() {
  const scen = $("fc-scenario").value;
  const step = CHECKPOINTS[Number($("fc-step").value)];
  const showContours = $("fc-contours").checked;
  $("fc-step-label").textContent = `t = ${step} (${step * 10} min)`;
  const g = await loadGrid(scen, step);
  const badge = $("fc-oof-badge");
  badge.textContent = g.is_out_of_fold ? "OUT-OF-FOLD (NO IN-SAMPLE)" : "BLIND PREDICTION";
  badge.className = "pill " + (g.is_out_of_fold ? "pill-amber" : "pill-cyan");
  const w = g.summary.weather_summary;
  $("fc-weather-strip").innerHTML = `
    <div>Gated Wind: <strong>${w.wind_speed_ms} m/s @ ${w.wind_dir_deg}°</strong></div>
    <div>Temp: <strong>${w.temp_c}°C</strong></div>
    <div>RH: <strong>${w.rel_humidity_pct}%</strong></div>
    <div>Late Packets Replayed: <strong>${g.summary.late_packets_replayed}</strong></div>
  `;
  drawGridHeatmap($("canvas-fc-3"), g.forecast.new_affected_3, { mode: "fire", wind: w, windField: true, contours: showContours });
  drawGridHeatmap($("canvas-fc-6"), g.forecast.new_affected_6, { mode: "fire", wind: w, windField: true, contours: showContours });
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
  $("sim-step-label").textContent = `Step ${state.simStep} / ${maxStep} (${state.simStep * 10} min)`;
  $("sim-progress-fill").style.width = `${Math.round((state.simStep / Math.max(maxStep, 1)) * 100)}%`;
  const f = frames[state.simStep];
  drawSimFrame($("canvas-sim-live"), f, { view: state.simView, historyFrames: frames.slice(0, state.simStep + 1) });
  if ($("sim-hud-time")) $("sim-hud-time").textContent = `T+${state.simStep * 10} MIN · STEP ${state.simStep}`;
  $("sim-stats").innerHTML = `<div>Active Burning: <strong style="color:#FF6B25">${f.burning_count}</strong></div><div>Affected Area: <strong>${f.affected_count} ha</strong></div><div>Seed: <strong>${state.containment.replay.seed}</strong></div>`;
  $("sim-units-list").innerHTML = f.units.map((u) => {
    const pct = Math.round((u.remaining / Math.max(u.capacity, 1)) * 100);
    const pillCls = u.status === "cooldown" ? "pill-amber" : u.status === "depleted" ? "pill-red" : "pill-cyan";
    const rowCls = u.status === "cooldown" ? "cooldown" : u.status === "depleted" ? "" : "active";
    const zone = u.target_r !== null ? `r${u.target_r}, c${u.target_c}` : "STANDBY";
    return `<div class="unit-row ${rowCls}">
      <div class="unit-head"><div><span class="unit-id-tag">${u.unit_id}</span><strong>${u.name}</strong></div><span class="pill ${pillCls}">${u.status.toUpperCase()}${u.cooldown_left > 0 ? " · CD " + u.cooldown_left : ""}</span></div>
      <div class="unit-bar-bg"><div class="unit-bar-fill" style="width:${pct}%"></div></div>
      <div class="unit-meta">
        <div>POS <strong>${u.row.toFixed(1)}, ${u.col.toFixed(1)}</strong></div>
        <div>CAP <strong>${u.remaining}/${u.capacity}</strong></div>
        <div>ZONE <strong>${zone}</strong></div>
      </div>
    </div>`;
  }).join("");
}

function toggleSimPlay() {
  state.simPlaying = !state.simPlaying;
  $("sim-play-btn").textContent = state.simPlaying ? "⏸ Pause" : "▶ Play";
  playTone(state.simPlaying ? 680 : 420, 0.06, "sine");
  if (state.simPlaying) {
    toast("Simulation replay running", "fire");
    const tick = () => {
      if (!state.simPlaying) return;
      const frames = state.containment.replay[$("sim-policy").value];
      if (state.simStep < frames.length - 1) { state.simStep++; renderLiveSimFrame(); }
      else { state.simPlaying = false; $("sim-play-btn").textContent = "▶ Play"; toast("Containment replay complete."); return; }
      state.simTimer = setTimeout(tick, Math.max(70, 380 / Number($("sim-speed").value)));
    };
    tick();
  } else { clearTimeout(state.simTimer); }
}

function renderCompareStatic() {
  const c = state.containment, cmp = c.comparison;
  $("cmp-kpis").innerHTML = [
    ["Mean Burned Reduction", `${cmp.mean_pct_improvement > 0 ? "+" : ""}${cmp.mean_pct_improvement}%`, `95% CI [${cmp.ci_95_low}%, ${cmp.ci_95_high}%]`, "green"],
    ["Median Improvement", `${cmp.median_pct_improvement > 0 ? "+" : ""}${cmp.median_pct_improvement}%`, `${c.n_eval_seeds} paired seeds`, ""],
    ["Wins / Ties / Losses", `${cmp.wins} / ${cmp.ties} / ${cmp.losses}`, "Optimised vs Baseline", "fire"],
    ["Ablation (No Forecast)", `${cmp.ablation_vs_baseline_pct > 0 ? "+" : ""}${cmp.ablation_vs_baseline_pct}%`, `Spread penalty tuned: ${c.selected_spread_penalty}`, ""],
  ].map(([l, v, s, cls]) => `<div class="kpi-card ${cls}"><div class="kpi-label">${l}</div><div class="kpi-value">${v}</div><div class="kpi-sub">${s}</div></div>`).join("");

  $("cmp-table").innerHTML = `<table><thead><tr><th>Policy</th><th>Mean Area (ha)</th><th>Median (ha)</th><th>Contain (m)</th><th>Resources</th></tr></thead><tbody>
    <tr><td>Baseline (Nearest)</td><td>${c.baseline.mean_burned_area_ha}</td><td>${c.baseline.median_burned_area_ha}</td><td>${c.baseline.mean_containment_min}</td><td>${c.baseline.mean_resources_used}</td></tr>
    <tr><td><strong style="color:#6ee7b7">Optimised (Forecast+Unc)</strong></td><td><strong>${c.optimised.mean_burned_area_ha}</strong></td><td><strong>${c.optimised.median_burned_area_ha}</strong></td><td><strong>${c.optimised.mean_containment_min}</strong></td><td><strong>${c.optimised.mean_resources_used}</strong></td></tr>
    <tr><td>Ablation (No Forecast)</td><td>${c.ablation_no_forecast.mean_burned_area_ha}</td><td>${c.ablation_no_forecast.median_burned_area_ha}</td><td>${c.ablation_no_forecast.mean_containment_min}</td><td>${c.ablation_no_forecast.mean_resources_used}</td></tr>
  </tbody></table>`;

  const canvas = $("cmp-chart"), ctx = canvas.getContext("2d");
  const W = canvas.width, H = canvas.height, pad = { l: 42, r: 16, t: 18, b: 30 };
  ctx.clearRect(0, 0, W, H); ctx.fillStyle = "#090D13"; ctx.fillRect(0, 0, W, H);
  const samples = c.paired_seed_samples;
  const maxY = Math.max(...samples.flatMap((s) => [s.baseline_ha, s.optimised_ha])) * 1.08;
  const xPos = (i) => pad.l + (i / Math.max(samples.length - 1, 1)) * (W - pad.l - pad.r);
  const yPos = (v) => pad.t + (1 - v / maxY) * (H - pad.t - pad.b);

  ctx.strokeStyle = "rgba(53,213,255,0.1)";
  for (let i = 0; i <= 4; i++) { const y = pad.t + (i / 4) * (H - pad.t - pad.b); ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(W - pad.r, y); ctx.stroke(); }

  ctx.strokeStyle = "#FF3030"; ctx.lineWidth = 1.7; ctx.beginPath();
  samples.forEach((s, i) => i === 0 ? ctx.moveTo(xPos(i), yPos(s.baseline_ha)) : ctx.lineTo(xPos(i), yPos(s.baseline_ha))); ctx.stroke();

  ctx.strokeStyle = "#10B981"; ctx.lineWidth = 2; ctx.beginPath();
  samples.forEach((s, i) => i === 0 ? ctx.moveTo(xPos(i), yPos(s.optimised_ha)) : ctx.lineTo(xPos(i), yPos(s.optimised_ha))); ctx.stroke();

  ctx.fillStyle = "#8B9BB4"; ctx.font = "10.5px ui-monospace, monospace";
  ctx.fillText(Math.round(maxY) + " ha", 4, pad.t + 10);
  ctx.fillText("Red: Baseline   Green: Optimised (50 paired seeds)", pad.l, H - 10);
  renderCompareFrame();
}

function renderCompareFrame() {
  const bFrames = state.containment.replay.baseline, oFrames = state.containment.replay.optimised;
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
      if (state.cmpStep < maxS) { state.cmpStep++; renderCompareFrame(); }
      else { state.cmpPlaying = false; $("cmp-play-btn").textContent = "▶ Play Paired Replay"; return; }
      state.cmpTimer = setTimeout(tick, 220);
    };
    tick();
  } else { clearTimeout(state.cmpTimer); }
}

function drawCalibrationCurve(canvas, bins, label) {
  const ctx = canvas.getContext("2d"), W = canvas.width, H = canvas.height, pad = { l: 34, r: 12, t: 18, b: 30 };
  ctx.clearRect(0, 0, W, H); ctx.fillStyle = "#090D13"; ctx.fillRect(0, 0, W, H);
  const px = (x) => pad.l + x * (W - pad.l - pad.r);
  const py = (y) => pad.t + (1 - y) * (H - pad.t - pad.b);
  ctx.strokeStyle = "rgba(53,213,255,0.2)"; ctx.setLineDash([4, 4]);
  ctx.beginPath(); ctx.moveTo(px(0), py(0)); ctx.lineTo(px(1), py(1)); ctx.stroke(); ctx.setLineDash([]);
  ctx.strokeStyle = "#FF6B25"; ctx.lineWidth = 2.2; ctx.beginPath();
  bins.forEach((b, i) => i === 0 ? ctx.moveTo(px(b.mean_pred), py(b.mean_true)) : ctx.lineTo(px(b.mean_pred), py(b.mean_true))); ctx.stroke();
  bins.forEach((b) => { ctx.fillStyle = "#FFB547"; ctx.beginPath(); ctx.arc(px(b.mean_pred), py(b.mean_true), 3.6, 0, Math.PI * 2); ctx.fill(); });
  ctx.fillStyle = "#8B9BB4"; ctx.font = "10px ui-monospace, monospace";
  ctx.fillText("1.0", 8, pad.t + 6); ctx.fillText("0.0", 8, H - pad.b);
  ctx.fillText(label, pad.l + 46, H - 9);
}

function drawBrierBarChart(m) {
  const canvas = $("metrics-bar-chart"); if (!canvas) return;
  const ctx = canvas.getContext("2d"), W = canvas.width, H = canvas.height, pad = { l: 48, r: 14, t: 24, b: 44 };
  ctx.clearRect(0, 0, W, H); ctx.fillStyle = "#090D13"; ctx.fillRect(0, 0, W, H);
  const targets = ["burning_now", "affected_now", "new_affected_3", "new_affected_6"];
  const maxB = Math.max(...targets.flatMap((t) => [m.hybrid[t].brier, m.ca_only[t].brier, m.belief_only[t].brier])) * 1.18;
  const grpW = (W - pad.l - pad.r) / targets.length;
  const barW = Math.min(20, grpW * 0.24);

  targets.forEach((t, i) => {
    const gx = pad.l + i * grpW + grpW * 0.14;
    [[m.hybrid[t].brier, "#FF6B25"], [m.ca_only[t].brier, "#35D5FF"], [m.belief_only[t].brier, "#64748b"]].forEach(([val, col], j) => {
      const bh = (val / Math.max(maxB, 0.001)) * (H - pad.t - pad.b);
      ctx.fillStyle = col;
      ctx.fillRect(gx + j * (barW + 4), H - pad.b - bh, barW, bh);
    });
    ctx.fillStyle = "#8B9BB4"; ctx.font = "9.5px ui-monospace, monospace";
    ctx.fillText(t.replace("new_affected_", "new_"), gx - 2, H - 24);
  });
  ctx.fillStyle = "#8B9BB4"; ctx.font = "10px ui-monospace, monospace";
  ctx.fillText(maxB.toFixed(3), 4, pad.t + 6);
  ctx.fillText("Orange: Hybrid   Cyan: CA-Only   Gray: Belief-Only", pad.l, H - 8);
}

function drawContainmentBarChart() {
  const canvas = $("metrics-contain-chart"), c = state.containment;
  if (!canvas || !c) return;
  const ctx = canvas.getContext("2d"), W = canvas.width, H = canvas.height;
  ctx.clearRect(0, 0, W, H); ctx.fillStyle = "#090D13"; ctx.fillRect(0, 0, W, H);
  const panels = [
    ["Mean Burned Area (ha)", [c.baseline.mean_burned_area_ha, c.optimised.mean_burned_area_ha, c.ablation_no_forecast.mean_burned_area_ha]],
    ["Containment Time (min)", [c.baseline.mean_containment_min, c.optimised.mean_containment_min, c.ablation_no_forecast.mean_containment_min]],
    ["Resources Used (units)", [c.baseline.mean_resources_used, c.optimised.mean_resources_used, c.ablation_no_forecast.mean_resources_used]],
  ];
  const cols = ["#FF3030", "#10B981", "#35D5FF"];
  const names = ["Base", "Opt", "Abl"];
  const pw = W / 3;
  panels.forEach(([title, vals], pi) => {
    const ox = pi * pw, maxV = Math.max(...vals, 1) * 1.18;
    ctx.fillStyle = "#F5F7FA"; ctx.font = "bold 11px ui-monospace, monospace";
    ctx.textAlign = "center"; ctx.fillText(title, ox + pw / 2, 24);
    vals.forEach((v, vi) => {
      const bw = 42, bx = ox + pw * 0.2 + vi * 58;
      const bh = (v / maxV) * (H - 86);
      const by = H - 36 - bh;
      ctx.fillStyle = cols[vi]; ctx.fillRect(bx, by, bw, bh);
      ctx.fillStyle = "#F5F7FA"; ctx.font = "10.5px ui-monospace, monospace";
      ctx.fillText(v.toFixed(1), bx + bw / 2, by - 5);
      ctx.fillStyle = "#8B9BB4"; ctx.fillText(names[vi], bx + bw / 2, H - 16);
    });
  });
  ctx.textAlign = "left";
}

function renderMetrics() {
  const m = state.metrics;
  $("metrics-note").textContent = "Honest Validation Disclosure: " + m.validation_note;
  const targets = ["burning_now", "affected_now", "new_affected_3", "new_affected_6"];
  $("metrics-table").innerHTML = `<table><thead><tr><th>Target</th><th>Hybrid Brier</th><th>CA-Only Brier</th><th>Belief-Only Brier</th><th>Hybrid AUC</th><th>CA-Only AUC</th><th>Hybrid LogLoss</th></tr></thead><tbody>` +
    targets.map((t) => {
      const h = m.hybrid[t], ca = m.ca_only[t], b = m.belief_only[t];
      return `<tr><td><code>${t}</code></td><td><strong style="color:#FFB547">${h.brier}</strong></td><td>${ca.brier}</td><td>${b.brier}</td><td><strong style="color:#35D5FF">${h.auc ?? "N/A"}</strong></td><td>${ca.auc ?? "N/A"}</td><td>${h.log_loss}</td></tr>`;
    }).join("") + `</tbody></table>`;
  drawBrierBarChart(m);
  drawContainmentBarChart();
  drawCalibrationCurve($("cal-curve-3"), m.hybrid.new_affected_3.calibration_curve, "+30m");
  drawCalibrationCurve($("cal-curve-6"), m.hybrid.new_affected_6.calibration_curve, "+60m");
  $("metrics-per-cp").innerHTML = `<table><thead><tr><th>Held-out Step</th><th>burning_now AUC</th><th>affected_now AUC</th><th>new_affected_3 Brier / AUC</th><th>new_affected_6 Brier / AUC</th></tr></thead><tbody>` +
    m.per_checkpoint.map((cp) => {
      const x = cp.metrics;
      return `<tr><td><strong>t = ${cp.cutoff_step}</strong></td><td>${x.burning_now.auc ?? "N/A"}</td><td>${x.affected_now.auc ?? "N/A"}</td><td>${x.new_affected_3.brier} / ${x.new_affected_3.auc ?? "N/A"}</td><td>${x.new_affected_6.brier} / ${x.new_affected_6.auc ?? "N/A"}</td></tr>`;
    }).join("") + `</tbody></table>`;
}

function switchPage(pageId) {
  playTone(540, 0.04, "sine", 0.025);
  document.querySelectorAll(".nav-btn").forEach((b) => b.classList.toggle("active", b.dataset.page === pageId));
  document.querySelectorAll(".page").forEach((p) => p.classList.toggle("active", p.id === "page-" + pageId));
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
  if (pageId === "wildlife" && window.WildlifeModule) window.WildlifeModule.render();
  if (pageId === "emergency" && window.EmergencyModule) window.EmergencyModule.render();
  if (pageId === "geomap" && window.GeoMapModule) window.GeoMapModule.init();
}

window.refreshUnifiedIntel = function () {
  const el = $("unified-intel-grid");
  if (!el || !state.containment) return;
  const wl = window.WildlifeModule ? window.WildlifeModule.items : [];
  const wlRisk = wl.filter((d) => {
    const rk = window.WildlifeModule.computeRisk(d.row, d.col).risk;
    return rk === "HIGH" || rk === "CRITICAL";
  }).length;
  const emg = window.EmergencyModule ? window.EmergencyModule.requests : [];
  const activeEmg = emg.filter((r) => r.status !== "Resolved").length;
  const medEmg = emg.filter((r) => r.category === "MEDICAL EMERGENCY" && r.status !== "Resolved").length;
  const g30 = state.gridCache["CAL01_30"];
  const activeFire = g30 ? g30.summary.expected_burning_cells : "—";
  const units = state.terrain ? state.terrain.resources.length : 6;
  el.innerHTML = [
    ["ACTIVE FIRE CELLS", activeFire],
    ["WILDLIFE LOGGED", wl.length],
    ["WILDLIFE AT RISK", wlRisk],
    ["ACTIVE EMERGENCIES", activeEmg],
    ["MEDICAL REQUESTS", medEmg],
    ["UNITS DEPLOYED", units],
  ].map(([l, v]) => `<div class="uni-tile"><span>${l}</span><strong>${v}</strong></div>`).join("");
};

async function init() {
  startAmbientFX();
  startLandingFX();
  $("enter-cc-btn").addEventListener("click", dismissLanding);
  $("skip-intro-btn").addEventListener("click", dismissLanding);
  $("replay-intro-btn").addEventListener("click", () => {
    state.landingActive = true;
    $("landing-overlay").classList.remove("exiting");
    startLandingFX();
  });
  $("sound-toggle-btn").addEventListener("click", () => {
    state.soundEnabled = !state.soundEnabled;
    $("sound-toggle-btn").classList.toggle("on", state.soundEnabled);
    $("sound-toggle-btn").setAttribute("aria-pressed", String(state.soundEnabled));
    $("sound-icon").textContent = state.soundEnabled ? "🔊" : "🔇";
    $("sound-label").textContent = state.soundEnabled ? "SFX ON" : "SFX OFF";
    if (state.soundEnabled) playTone(660, 0.07, "triangle");
    toast(state.soundEnabled ? "Command audio enabled" : "Command audio muted");
  });

  try {
    const [overview, dq, reliability, metrics, containment, terrain] = await Promise.all([
      fetchJson("/api/overview"), fetchJson("/api/data-quality"), fetchJson("/api/reliability"),
      fetchJson("/api/metrics"), fetchJson("/api/containment"), fetchJson("/api/terrain"),
    ]);
    Object.assign(state, { overview, dq, reliability, metrics, containment, terrain });
    $("loading-overlay").classList.add("hidden");

    const pill = $("top-data-pill");
    if (overview.is_synthetic) {
      $("synthetic-banner").classList.remove("hidden");
      pill.textContent = "SYNTHETIC DATA"; pill.className = "pill pill-amber";
    } else {
      pill.textContent = "REAL DATA"; pill.className = "pill pill-green";
    }

    await renderOverview();
    if (window.WildlifeModule) window.WildlifeModule.bind();
    if (window.EmergencyModule) window.EmergencyModule.bind();
    window.refreshUnifiedIntel();
    document.querySelectorAll("[data-jump]").forEach((b) => b.addEventListener("click", () => switchPage(b.dataset.jump)));
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/static/sw.js").catch(() => {});

    document.querySelectorAll(".nav-btn").forEach((btn) => btn.addEventListener("click", () => switchPage(btn.dataset.page)));
    $("ov-launch-sim-btn").addEventListener("click", () => { switchPage("live-sim"); if (!state.simPlaying) toggleSimPlay(); });
    $("mobile-menu-btn").addEventListener("click", () => $("sidebar").classList.toggle("open"));
    document.querySelectorAll(".layer-pill").forEach((b) => b.addEventListener("click", () => {
      document.querySelectorAll(".layer-pill").forEach((x) => x.classList.remove("active"));
      b.classList.add("active"); state.heroLayer = b.dataset.layer; playTone(600, 0.04); renderHeroMap();
    }));
    ["hero-opt-labels", "hero-opt-wind", "hero-opt-risk", "hero-opt-pred", "hero-opt-units"].forEach((id) => $(id).addEventListener("change", renderHeroMap));
    attachMapController($("canvas-hero-map"), state.heroView, renderHeroMap, $("hero-zoom-readout"), "hero-map-card", "hero-fullscreen", "hero-zoom-in", "hero-zoom-out", "hero-zoom-reset");
    attachMapController($("canvas-sim-live"), state.simView, renderLiveSimFrame, null, "sim-map-card", "sim-fullscreen", "sim-zoom-in", "sim-zoom-out", "sim-zoom-reset");
    $("rel-scenario").addEventListener("change", renderReliability);
    $("bt-step").addEventListener("input", renderBeliefTruth);
    $("bt-split-slider").addEventListener("input", renderBeliefTruth);
    $("fc-scenario").addEventListener("change", renderForecast);
    $("fc-step").addEventListener("input", renderForecast);
    $("fc-contours").addEventListener("change", renderForecast);
    $("sim-play-btn").addEventListener("click", toggleSimPlay);
    $("sim-reset-btn").addEventListener("click", () => { state.simPlaying = false; clearTimeout(state.simTimer); $("sim-play-btn").textContent = "▶ Play"; state.simStep = 0; renderLiveSimFrame(); });
    $("sim-policy").addEventListener("change", () => { state.simStep = 0; renderLiveSimFrame(); });
    $("sim-scrubber").addEventListener("input", (e) => { state.simStep = Number(e.target.value); renderLiveSimFrame(); });
    $("cmp-play-btn").addEventListener("click", toggleComparePlay);
    $("cmp-reset-btn").addEventListener("click", () => { state.cmpPlaying = false; clearTimeout(state.cmpTimer); $("cmp-play-btn").textContent = "▶ Play Paired Replay"; state.cmpStep = 0; renderCompareFrame(); });
  } catch (err) {
    $("loading-overlay").classList.add("hidden");
    $("error-box").classList.remove("hidden");
    $("error-box").textContent = "Failed to load command telemetry: " + err.message;
  }
}

document.addEventListener("DOMContentLoaded", init);
