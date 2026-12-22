/* MODULE 1: AI Wildlife Intelligence & Rescue (Offline DEMO / Operator-Assisted Mode)
 * - Uses local browser preview & WebAudio waveform capture (zero cloud uploads).
 * - Computes REAL spatial risk scores against CAL01_30 fire belief & forecast grids.
 * - Never invents GPS coordinates from images/audio; unassigned = LOCATION UNKNOWN.
 */
"use strict";

const WL_STORE_KEY = "fireline_wildlife_detections_v1";
const WL_RISK_COLORS = { LOW: "#10B981", MODERATE: "#FACC15", HIGH: "#FF6B25", CRITICAL: "#FF3030", UNKNOWN: "#64748b" };

window.WildlifeModule = {
  items: [],
  currentImg: null,
  currentAudioStream: null,
  audioRAF: null,

  load() {
    try { this.items = JSON.parse(localStorage.getItem(WL_STORE_KEY) || "[]"); } catch (_) { this.items = []; }
    if (this.items.length === 0) this.seedDemo(false);
  },

  save() {
    try { localStorage.setItem(WL_STORE_KEY, JSON.stringify(this.items)); } catch (_) {}
    if (typeof window.refreshUnifiedIntel === "function") window.refreshUnifiedIntel();
  },

  computeRisk(row, col) {
    if (row === null || col === null || row === "" || col === "" || isNaN(row) || isNaN(col)) {
      return { risk: "UNKNOWN", priority: 25, distCells: null, zone: "LOCATION UNKNOWN", note: "Assign operator coordinates for spatial risk." };
    }
    const g = state.gridCache["CAL01_30"];
    if (!g) return { risk: "MODERATE", priority: 40, distCells: null, zone: `r${row}, c${col}`, note: "Grid not yet loaded." };
    const r = Math.max(0, Math.min(63, Math.round(Number(row))));
    const c = Math.max(0, Math.min(63, Math.round(Number(col))));
    const idx = r * 64 + c;
    const pBurn = g.belief.p_burning[idx] || 0;
    const pAff = g.belief.p_affected[idx] || 0;
    const p6 = g.forecast.new_affected_6[idx] || 0;
    const fuel = state.terrain ? state.terrain.fuel[idx] : 0.5;

    // Real Euclidean distance to nearest active burning cell (p_burning >= 0.35)
    let minDist = 999;
    for (let i = 0; i < g.belief.p_burning.length; i++) {
      if (g.belief.p_burning[i] >= 0.35) {
        const dr = ((i / 64) | 0) - r, dc = (i % 64) - c;
        const d = Math.hypot(dr, dc);
        if (d < minDist) minDist = d;
      }
    }
    const dist = minDist < 900 ? Number(minDist.toFixed(1)) : null;

    // Transparent, explainable rescue priority score (0-100)
    const distScore = dist !== null ? Math.max(0, 45 - dist * 2.2) : 0;
    const spreadScore = p6 * 35;
    const fuelScore = fuel * 12;
    const stateScore = Math.max(pBurn, pAff * 0.6) * 18;
    const priority = Math.round(Math.min(100, distScore + spreadScore + fuelScore + stateScore));

    const risk = priority >= 72 ? "CRITICAL" : priority >= 48 ? "HIGH" : priority >= 26 ? "MODERATE" : "LOW";
    const zone = dist !== null && dist <= 3 ? "ACTIVE FIRE FRONT" : p6 >= 0.25 ? "PREDICTED SPREAD (+60m)" : fuel >= 0.72 ? "DENSE FOREST" : "BUFFER SECTOR";
    return {
      risk, priority, distCells: dist, zone,
      note: `dist=${dist ?? "n/a"} cells (${dist !== null ? Math.round(dist * 100) + "m" : "n/a"}), p6=${(p6 * 100).toFixed(0)}%, fuel=${(fuel * 100).toFixed(0)}%`,
    };
  },

  seedDemo(notify = true) {
    const samples = [
      { species: "Elephant", method: "Image", confidence: 89, row: 28, col: 36, soundCat: null, status: "Rescue Requested", demo: true, note: "DEMO sighting near eastern spread corridor" },
      { species: "Deer", method: "Audio", confidence: 76, row: 34, col: 25, soundCat: "Mammal Vocalisation", status: "Monitoring", demo: true, note: "DEMO acoustic cue near buffer sector" },
      { species: "Tiger", method: "Image", confidence: 82, row: 22, col: 41, soundCat: null, status: "Monitoring", demo: true, note: "DEMO drone frame — operator pinned" },
      { species: "Bird", method: "Audio", confidence: 71, row: null, col: null, soundCat: "Bird Call", status: "Location Unknown", demo: true, note: "DEMO audio clip — no GPS metadata" },
      { species: "Wild Boar", method: "Image", confidence: 84, row: 38, col: 34, soundCat: null, status: "Resolved", demo: true, note: "DEMO guided safely toward water channel" },
    ];
    this.items = samples.map((s, i) => ({
      id: "WL-DEMO-" + (101 + i),
      timestamp: new Date(Date.now() - (5 - i) * 7 * 60000).toISOString(),
      ...s,
    }));
    this.save();
    if (notify) {
      toast("Loaded 5 DEMO wildlife sightings (labelled DEMO).", "fire");
      this.render();
    }
  },

  drawPreviewCanvas(box = null, species = "", conf = 0) {
    const canvas = $("wl-img-canvas");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const W = canvas.width, H = canvas.height;
    ctx.fillStyle = "#080B10"; ctx.fillRect(0, 0, W, H);
    if (this.currentImg) {
      const scale = Math.min(W / this.currentImg.width, H / this.currentImg.height);
      const dw = this.currentImg.width * scale, dh = this.currentImg.height * scale;
      ctx.drawImage(this.currentImg, (W - dw) / 2, (H - dh) / 2, dw, dh);
    } else {
      // Subtle forest-grid placeholder
      ctx.strokeStyle = "rgba(16,185,129,0.16)";
      for (let x = 0; x < W; x += 28) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
      for (let y = 0; y < H; y += 28) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
      ctx.fillStyle = "#8B9BB4"; ctx.font = "12px ui-monospace, monospace"; ctx.textAlign = "center";
      ctx.fillText("No image loaded — upload local file or click Load Demo Sample", W / 2, H / 2);
      ctx.textAlign = "left";
    }
    if (box) {
      ctx.strokeStyle = "#10B981"; ctx.lineWidth = 2.4;
      ctx.strokeRect(box.x, box.y, box.w, box.h);
      ctx.fillStyle = "rgba(16,185,129,0.9)";
      const label = `${species} · ${conf}% [DEMO]`;
      const tw = ctx.measureText(label).width + 12;
      ctx.fillRect(box.x, Math.max(0, box.y - 20), tw, 20);
      ctx.fillStyle = "#080B10"; ctx.font = "bold 11px ui-monospace, monospace";
      ctx.fillText(label, box.x + 6, Math.max(13, box.y - 6));
    }
  },

  loadSampleImage() {
    const off = document.createElement("canvas");
    off.width = 460; off.height = 270;
    const c = off.getContext("2d");
    const g = c.createLinearGradient(0, 0, 0, 270);
    g.addColorStop(0, "#10281c"); g.addColorStop(1, "#0b1a14");
    c.fillStyle = g; c.fillRect(0, 0, 460, 270);
    // Stylized silhouette scene clearly labelled DEMO
    c.fillStyle = "#18402b";
    for (let i = 0; i < 9; i++) { c.beginPath(); c.arc(i * 58, 70 + (i % 3) * 18, 42, 0, Math.PI * 2); c.fill(); }
    c.fillStyle = "#2d3748";
    c.beginPath(); c.ellipse(225, 162, 62, 36, 0, 0, Math.PI * 2); c.fill();
    c.beginPath(); c.arc(168, 148, 22, 0, Math.PI * 2); c.fill();
    c.fillRect(184, 185, 14, 34); c.fillRect(212, 185, 14, 34); c.fillRect(240, 185, 14, 34); c.fillRect(262, 185, 12, 34);
    c.fillStyle = "rgba(255,181,71,0.9)"; c.font = "bold 11px ui-monospace, monospace";
    c.fillText("SYNTHETIC DEMO DRONE FRAME (NOT REAL CAMERA PHOTO)", 12, 22);
    const img = new Image();
    img.onload = () => { this.currentImg = img; this.drawPreviewCanvas(); };
    img.src = off.toDataURL();
    toast("Loaded synthetic demo drone frame.");
  },

  runImageScan() {
    const beam = $("wl-scan-beam");
    const species = $("wl-img-species").value;
    const conf = Math.max(1, Math.min(99, Number($("wl-img-conf").value) || 84));
    const assign = $("wl-img-assign-loc").checked;
    const rowVal = assign && $("wl-img-row").value !== "" ? Number($("wl-img-row").value) : null;
    const colVal = assign && $("wl-img-col").value !== "" ? Number($("wl-img-col").value) : null;

    beam.classList.remove("hidden");
    setTimeout(() => {
      beam.classList.add("hidden");
      const box = { x: 138, y: 112, w: 162, h: 112 };
      this.drawPreviewCanvas(box, species, conf);
      this.items.unshift({
        id: "WL-IMG-" + Date.now().toString().slice(-4),
        timestamp: new Date().toISOString(),
        species, method: "Image", confidence: conf,
        row: rowVal, col: colVal, soundCat: null,
        status: "Rescue Requested", demo: true,
        note: rowVal !== null ? "DEMO scan — operator assigned grid location" : "DEMO scan — LOCATION UNKNOWN (no GPS metadata)",
      });
      this.save();
      this.render();
      toast(`Logged ${species} detection [DEMO] (${rowVal !== null ? `r${rowVal},c${colVal}` : "LOCATION UNKNOWN"}).`, "fire");
    }, 950);
  },

  drawStaticWaveform(label) {
    const canvas = $("wl-aud-canvas"); if (!canvas) return;
    const ctx = canvas.getContext("2d"), W = canvas.width, H = canvas.height;
    ctx.fillStyle = "#080B10"; ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = "rgba(255,181,71,0.18)";
    ctx.beginPath(); ctx.moveTo(0, H / 2); ctx.lineTo(W, H / 2); ctx.stroke();
    ctx.strokeStyle = "#FFB547"; ctx.lineWidth = 1.8; ctx.beginPath();
    for (let x = 0; x < W; x += 3) {
      const amp = (Math.sin(x * 0.08) * Math.sin(x * 0.017) * 0.75 + Math.sin(x * 0.21) * 0.25) * (H * 0.36);
      x === 0 ? ctx.moveTo(x, H / 2 + amp) : ctx.lineTo(x, H / 2 + amp);
    }
    ctx.stroke();
    ctx.fillStyle = "#FFB547"; ctx.font = "10.5px ui-monospace, monospace";
    ctx.fillText(label, 10, 18);
  },

  async toggleMic() {
    if (this.currentAudioStream) {
      this.currentAudioStream.getTracks().forEach((t) => t.stop());
      this.currentAudioStream = null;
      if (this.audioRAF) cancelAnimationFrame(this.audioRAF);
      $("wl-aud-status").textContent = "Microphone stopped.";
      $("wl-mic-btn").textContent = "🎤 Mic Capture";
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      this.currentAudioStream = stream;
      $("wl-mic-btn").textContent = "⏹ Stop Mic";
      $("wl-aud-status").textContent = "Live microphone waveform active (no cloud recording).";
      const actx = new (window.AudioContext || window.webkitAudioContext)();
      const src = actx.createMediaStreamSource(stream);
      const analyser = actx.createAnalyser(); analyser.fftSize = 128;
      src.connect(analyser);
      const buf = new Uint8Array(analyser.frequencyBinCount);
      const canvas = $("wl-aud-canvas"), ctx = canvas.getContext("2d");
      const loop = () => {
        if (!this.currentAudioStream) return;
        analyser.getByteTimeDomainData(buf);
        ctx.fillStyle = "#080B10"; ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.strokeStyle = "#10B981"; ctx.lineWidth = 2; ctx.beginPath();
        const slice = canvas.width / buf.length;
        for (let i = 0; i < buf.length; i++) {
          const y = (buf[i] / 128.0) * (canvas.height / 2);
          i === 0 ? ctx.moveTo(0, y) : ctx.lineTo(i * slice, y);
        }
        ctx.stroke();
        this.audioRAF = requestAnimationFrame(loop);
      };
      loop();
    } catch (err) {
      $("wl-aud-status").textContent = "Mic permission unavailable: " + err.message;
      toast("Microphone unavailable — upload audio or use Demo Audio.");
    }
  },

  logAudio() {
    const cat = $("wl-aud-category").value;
    const species = $("wl-aud-species").value;
    this.items.unshift({
      id: "WL-AUD-" + Date.now().toString().slice(-4),
      timestamp: new Date().toISOString(),
      species, method: "Audio", confidence: 73,
      row: null, col: null, soundCat: cat,
      status: "Location Unknown", demo: true,
      note: "DEMO audio log — LOCATION UNKNOWN until operator assigns grid cell",
    });
    this.save();
    this.render();
    toast(`Logged ${cat} (${species}) [DEMO].`);
  },

  drawMapAndCharts() {
    const g = state.gridCache["CAL01_30"];
    const mc = $("canvas-wl-map");
    if (mc && g && state.terrain) {
      const ctx = mc.getContext("2d"), w = mc.width, h = mc.height, cw = w / 64, ch = h / 64;
      for (let r = 0; r < 64; r++) {
        for (let c = 0; c < 64; c++) {
          const idx = r * 64 + c;
          if (state.terrain.burnable[idx] === 0) ctx.fillStyle = "#16356b";
          else if (g.belief.p_burning[idx] > 0.30) ctx.fillStyle = "#FF3030";
          else if (g.belief.p_affected[idx] > 0.50) ctx.fillStyle = "#323741";
          else if (g.forecast.new_affected_6[idx] > 0.22) ctx.fillStyle = "rgba(255,107,37,0.45)";
          else ctx.fillStyle = `rgb(14,${Math.floor(26 + state.terrain.fuel[idx] * 38)},22)`;
          ctx.fillRect(c * cw, r * ch, Math.ceil(cw), Math.ceil(ch));
        }
      }
      this.items.forEach((d) => {
        if (d.row === null || d.col === null) return;
        const rk = this.computeRisk(d.row, d.col);
        const x = (d.col + 0.5) * cw, y = (d.row + 0.5) * ch;
        const col = WL_RISK_COLORS[rk.risk] || "#35D5FF";
        ctx.beginPath(); ctx.arc(x, y, 11, 0, Math.PI * 2); ctx.fillStyle = col + "38"; ctx.fill();
        ctx.beginPath(); ctx.arc(x, y, 5.5, 0, Math.PI * 2); ctx.fillStyle = col; ctx.fill();
        ctx.strokeStyle = "#080B10"; ctx.lineWidth = 1.5; ctx.stroke();
        ctx.fillStyle = "#F5F7FA"; ctx.font = "bold 9px ui-monospace, monospace";
        ctx.fillText(d.species, x + 8, y + 3);
      });
    }

    // Species distribution chart
    const sc = $("wl-species-chart");
    if (sc) {
      const ctx = sc.getContext("2d"), W = sc.width, H = sc.height;
      ctx.fillStyle = "#090D13"; ctx.fillRect(0, 0, W, H);
      const counts = {};
      this.items.forEach((d) => { counts[d.species] = (counts[d.species] || 0) + 1; });
      const entries = Object.entries(counts).sort((a, b) => b[1] - a[1]);
      const maxV = Math.max(...entries.map((e) => e[1]), 1);
      ctx.font = "10.5px ui-monospace, monospace";
      entries.forEach(([sp, cnt], i) => {
        const y = 26 + i * 26;
        ctx.fillStyle = "#8B9BB4"; ctx.fillText(sp, 12, y + 12);
        const bw = (cnt / maxV) * (W - 180);
        ctx.fillStyle = "#10B981"; ctx.fillRect(120, y, Math.max(6, bw), 15);
        ctx.fillStyle = "#F5F7FA"; ctx.fillText(String(cnt), 126 + bw, y + 12);
      });
    }

    // Risk distribution chart
    const rc = $("wl-risk-chart");
    if (rc) {
      const ctx = rc.getContext("2d"), W = rc.width, H = rc.height;
      ctx.fillStyle = "#090D13"; ctx.fillRect(0, 0, W, H);
      const buckets = { LOW: 0, MODERATE: 0, HIGH: 0, CRITICAL: 0, UNKNOWN: 0 };
      this.items.forEach((d) => { buckets[this.computeRisk(d.row, d.col).risk]++; });
      const keys = Object.keys(buckets);
      const maxV = Math.max(...Object.values(buckets), 1);
      const bw = 54, gap = (W - 60 - keys.length * bw) / Math.max(keys.length - 1, 1);
      keys.forEach((k, i) => {
        const x = 30 + i * (bw + gap);
        const bh = (buckets[k] / maxV) * (H - 72);
        ctx.fillStyle = WL_RISK_COLORS[k]; ctx.fillRect(x, H - 34 - bh, bw, Math.max(3, bh));
        ctx.fillStyle = "#F5F7FA"; ctx.font = "bold 11px ui-monospace, monospace"; ctx.textAlign = "center";
        ctx.fillText(String(buckets[k]), x + bw / 2, H - 40 - bh);
        ctx.fillStyle = "#8B9BB4"; ctx.font = "9.5px ui-monospace, monospace";
        ctx.fillText(k, x + bw / 2, H - 16);
      });
      ctx.textAlign = "left";
    }
  },

  inspectItem(id) {
    const d = this.items.find((x) => x.id === id); if (!d) return;
    const rk = this.computeRisk(d.row, d.col);
    $("wl-detail-body").innerHTML = `
      <h3 style="margin:0 0 10px;color:#10B981;">${d.species} — <code>${d.id}</code> <span class="pill pill-amber">DEMO</span></h3>
      <p class="muted" style="margin:0 0 10px;">Method: <strong>${d.method}</strong> · Confidence: <strong>${d.confidence}%</strong><br>
      Location: <strong>${d.row !== null ? `Grid r${d.row}, c${d.col}` : "LOCATION UNKNOWN"}</strong><br>
      Zone: <strong>${rk.zone}</strong> · Risk: <strong style="color:${WL_RISK_COLORS[rk.risk]}">${rk.risk}</strong> (Priority ${rk.priority}/100)<br>
      Criteria: <code>${rk.note}</code></p>
      <div class="export-bar" style="justify-content:flex-end;">
        <button class="btn" id="wl-det-close">Close</button>
      </div>`;
    $("wl-detail-modal").classList.remove("hidden");
    $("wl-det-close").onclick = () => $("wl-detail-modal").classList.add("hidden");
  },

  render() {
    const enriched = this.items.map((d) => ({ ...d, _rk: this.computeRisk(d.row, d.col) }));
    const highRisk = enriched.filter((d) => d._rk.risk === "HIGH" || d._rk.risk === "CRITICAL").length;
    const uniqSpecies = new Set(enriched.map((d) => d.species)).size;
    const rescueReqs = enriched.filter((d) => d.status === "Rescue Requested").length;
    const resolved = enriched.filter((d) => d.status === "Resolved").length;

    $("wl-kpis").innerHTML = [
      ["Total Detections", enriched.length, "Local history (DEMO labelled)", "green"],
      ["Species Detected", uniqSpecies, "Distinct classes logged", ""],
      ["High / Critical Risk", highRisk, "Computed vs CAL01 fire grid", "fire"],
      ["Rescue Requests", rescueReqs, "Awaiting dispatch / active", ""],
      ["Resolved Cases", resolved, "Marked safe / completed", "green"],
    ].map(([l, v, s, c]) => `<div class="kpi-card ${c}"><div class="kpi-label">${l}</div><div class="kpi-value">${v}</div><div class="kpi-sub">${s}</div></div>`).join("");

    $("wl-table-wrap").innerHTML = `<table><thead><tr><th>ID</th><th>Species</th><th>Method</th><th>Location</th><th>Dist Fire</th><th>Risk</th><th>Priority</th><th>Status</th><th>Action</th></tr></thead><tbody>` +
      enriched.map((d) => {
        const loc = d.row !== null ? `r${d.row}, c${d.col}` : `<code>LOCATION UNKNOWN</code>`;
        const dist = d._rk.distCells !== null ? `${Math.round(d._rk.distCells * 100)}m` : "—";
        return `<tr>
          <td><code>${d.id}</code></td>
          <td><strong>${d.species}</strong>${d.soundCat ? `<br><small class="muted">${d.soundCat}</small>` : ""}</td>
          <td>${d.method} (${d.confidence}%)</td>
          <td>${loc}</td>
          <td>${dist}</td>
          <td><span class="pill" style="border-color:${WL_RISK_COLORS[d._rk.risk]};color:${WL_RISK_COLORS[d._rk.risk]}">${d._rk.risk}</span></td>
          <td><strong>${d._rk.priority}</strong></td>
          <td>${d.status}</td>
          <td><button class="btn" onclick="WildlifeModule.inspectItem('${d.id}')">Inspect</button></td>
        </tr>`;
      }).join("") + `</tbody></table>`;

    this.drawPreviewCanvas();
    this.drawMapAndCharts();
  },

  bind() {
    this.load();
    $("wl-img-input").addEventListener("change", (e) => {
      const f = e.target.files[0]; if (!f) return;
      const img = new Image();
      img.onload = () => { this.currentImg = img; this.drawPreviewCanvas(); toast("Loaded local image: " + f.name); };
      img.src = URL.createObjectURL(f);
    });
    $("wl-load-sample-img").addEventListener("click", () => this.loadSampleImage());
    $("wl-img-analyze-btn").addEventListener("click", () => this.runImageScan());
    $("wl-aud-input").addEventListener("change", (e) => {
      const f = e.target.files[0]; if (!f) return;
      $("wl-aud-status").textContent = "Loaded audio: " + f.name + " (local only — no cloud upload).";
      this.drawStaticWaveform("AUDIO WAVEFORM: " + f.name + " [DEMO]");
    });
    $("wl-load-sample-aud").addEventListener("click", () => {
      $("wl-aud-status").textContent = "Loaded synthetic demo audio clip.";
      this.drawStaticWaveform("DEMO FOREST ACOUSTIC SAMPLE [UNVALIDATED]");
    });
    $("wl-mic-btn").addEventListener("click", () => this.toggleMic());
    $("wl-aud-log-btn").addEventListener("click", () => this.logAudio());
    $("wl-seed-demo-btn").addEventListener("click", () => this.seedDemo(true));
    $("wl-clear-btn").addEventListener("click", () => {
      this.items = []; this.save(); this.render(); toast("Cleared local wildlife detection history.");
    });
  },
};
