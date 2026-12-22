/* FIRELINE: BLACKOUT — Phases 1-5 Upgrade Module
 * - Phase 1: Cut the Network blackout flicker, Fog of War entropy overlay, Late Packet Replay, Reduce Motion
 * - Phase 2: WebAudio synthesizer (radar ping, packet, late packet, ignition, dispatch, SOS) + Volume & localStorage
 * - Phase 3: Local SVG 8-species Sample Gallery (one-click DEMO scan -> real CAL01 spatial risk score)
 * - Phase 4: Judge Demo 90-second guided tour + interactive glossary tooltips
 * - Phase 5: Offline Report downloads (Printable PDF Mission Report, Metrics JSON, Wildlife CSV, Emergency CSV)
 */
"use strict";

(function () {
  const GLOSSARY = {
    belief: "Bayesian belief = estimated probability that each cell is unburnt, burning, or burnt using only arrived packets.",
    entropy: "Shannon entropy = uncertainty (0 = confident, 1 = maximum uncertainty) shown as Fog of War on the map.",
    brier: "Brier score = mean squared probability error (0.000 is perfect; lower is better).",
    calibration: "Calibration = when a model predicts 70%, roughly 70% of those cells actually burn.",
    oof: "OOF (Out-of-Fold) = predictions made on a held-out checkpoint never seen during training or calibration.",
  };

  const SAMPLES = [
    { species: "Elephant", emoji: "🐘", conf: 89, row: 28, col: 36, note: "DEMO SAMPLE — east spread corridor" },
    { species: "Deer", emoji: "🦌", conf: 83, row: 34, col: 25, note: "DEMO SAMPLE — buffer forest zone" },
    { species: "Tiger", emoji: "🐅", conf: 86, row: 22, col: 41, note: "DEMO SAMPLE — ridge patrol sector" },
    { species: "Leopard", emoji: "🐆", conf: 78, row: 26, col: 44, note: "DEMO SAMPLE — canopy fringe" },
    { species: "Bear", emoji: "🐻", conf: 81, row: 39, col: 29, note: "DEMO SAMPLE — lower slope" },
    { species: "Monkey", emoji: "🐒", conf: 87, row: 31, col: 24, note: "DEMO SAMPLE — west canopy" },
    { species: "Wild Boar", emoji: "🐗", conf: 84, row: 38, col: 34, note: "DEMO SAMPLE — near water channel" },
    { species: "Bird", emoji: "🦜", conf: 74, row: null, col: null, note: "DEMO SAMPLE — LOCATION UNKNOWN (no GPS)" },
  ];

  const TOUR_STEPS = [
    { page: "overview", title: "1. Cut the Network (Offline Resilience)", body: "Try the ⚡ Cut Network button in the top bar. The screen flickers, status flips to OFFLINE, and the entire wildfire simulation keeps running with zero internet." },
    { page: "overview", title: "2. Fog of War & Future Ghost", body: "On the Satellite Wildfire Map, grey haze tracks real belief entropy (uncertainty), orange dashed outlines show +60m predicted spread, and arrows follow gated wind." },
    { page: "belief-truth", title: "3. Late Packet Replay (Causal Gating)", body: "Use the split-screen slider to compare Bayesian Belief vs CAL01 Truth, or press ↺ Replay Late Packets to watch belief correct chronologically without future leaks." },
    { page: "forecast", title: "4. Calibrated Forecast Explorer", body: "Inspect +30m and +60m wildfire spread probabilities across CAL01 (strictly out-of-fold), BLIND01, and BLIND02." },
    { page: "compare", title: "5. Paired Dispatch Race (50 Seeds)", body: "Baseline (nearest fire) vs Optimised (forecast + uncertainty) start from identical fire states and random draws. Press Play to watch live burned-area counters diverge." },
    { page: "reports", title: "6. Offline Reports & CSV Exports", body: "Generate a printable PDF Mission Report or download Predictions CSV, Metrics JSON, Wildlife CSV, and Emergency CSV — all cached offline via the Service Worker." },
  ];

  let netCut = false;
  let tourIdx = 0;
  let sfxVol = Number(localStorage.getItem("fireline_sfx_vol") ?? 40) / 100;

  function synthCue(kind) {
    if (!state.soundEnabled || sfxVol <= 0.01) return;
    try {
      if (!state.audioCtx) state.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const ctx = state.audioCtx, t = ctx.currentTime;
      const osc = ctx.createOscillator(), g = ctx.createGain();
      const map = {
        radar: [880, 0.12, "sine", 0.06],
        packet: [640, 0.06, "triangle", 0.05],
        late: [480, 0.11, "sawtooth", 0.04],
        ignition: [240, 0.14, "sawtooth", 0.05],
        dispatch: [720, 0.09, "square", 0.035],
        sos: [960, 0.28, "square", 0.06],
      };
      const [freq, dur, type, base] = map[kind] || map.packet;
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t);
      if (kind === "sos") osc.frequency.setValueAtTime(720, t + 0.14);
      g.gain.setValueAtTime(base * sfxVol, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      osc.connect(g); g.connect(ctx.destination);
      osc.start(t); osc.stop(t + dur);
    } catch (_) {}
  }

  function downloadBlob(filename, content, mime) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = filename; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 500);
  }

  function initBlackoutAndMotion() {
    const cutBtn = $("cut-net-btn"), netPill = $("net-mode-pill");
    if (cutBtn) {
      cutBtn.addEventListener("click", () => {
        netCut = !netCut;
        document.body.classList.remove("blackout-flicker");
        void document.body.offsetWidth;
        document.body.classList.add("blackout-flicker");
        cutBtn.classList.toggle("is-offline", netCut);
        cutBtn.textContent = netCut ? "↻ Restore Net" : "⚡ Cut Network";
        if (netPill) {
          netPill.textContent = netCut ? "OFFLINE (LOCAL ONLY)" : "NO FUTURE LEAK";
          netPill.className = "pill " + (netCut ? "pill-red" : "pill-cyan");
        }
        synthCue(netCut ? "late" : "radar");
        toast(netCut ? "Network severed — running 100% offline from local state." : "Network restored — causal gate active.", netCut ? "fire" : "info");
      });
    }

    const rmToggle = $("reduce-motion-toggle");
    const sysPref = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const savedRm = localStorage.getItem("fireline_reduce_motion");
    const initialRm = savedRm !== null ? savedRm === "1" : sysPref;
    document.body.classList.toggle("reduce-motion", initialRm);
    if (rmToggle) {
      rmToggle.checked = initialRm;
      rmToggle.addEventListener("change", () => {
        document.body.classList.toggle("reduce-motion", rmToggle.checked);
        localStorage.setItem("fireline_reduce_motion", rmToggle.checked ? "1" : "0");
        toast(rmToggle.checked ? "Reduced motion enabled." : "Full motion restored.");
      });
    }

    const volSlider = $("sound-vol-slider");
    if (volSlider) {
      volSlider.value = String(Math.round(sfxVol * 100));
      volSlider.addEventListener("input", () => {
        sfxVol = Number(volSlider.value) / 100;
        localStorage.setItem("fireline_sfx_vol", String(volSlider.value));
      });
    }

    // Wrap hero map to draw Entropy Fog of War overlay when enabled
    const origHero = window.renderSatelliteHeroMap;
    if (typeof origHero === "function") {
      window.renderSatelliteHeroMap = function (g) {
        origHero(g);
        const fogChk = $("hero-opt-fog");
        const canvas = $("canvas-hero-map");
        if (!fogChk || !fogChk.checked || !canvas || !g?.belief?.uncertainty) return;
        const ctx = canvas.getContext("2d"), w = canvas.width, h = canvas.height, cw = w / 64, ch = h / 64;
        const unc = g.belief.uncertainty, view = state.heroView || { zoom: 1, panX: 0, panY: 0 };
        ctx.save();
        ctx.translate(w / 2 + view.panX, h / 2 + view.panY);
        ctx.scale(view.zoom, view.zoom);
        ctx.translate(-w / 2, -h / 2);
        for (let i = 0; i < unc.length; i++) {
          if (unc[i] > 0.14) {
            ctx.fillStyle = `rgba(148,163,184,${Math.min(0.42, unc[i] * 0.48)})`;
            ctx.fillRect((i % 64) * cw, ((i / 64) | 0) * ch, Math.ceil(cw), Math.ceil(ch));
          }
        }
        ctx.restore();
      };
    }
    const fogEl = $("hero-opt-fog");
    if (fogEl) fogEl.addEventListener("change", () => { if (typeof renderHeroMap === "function") renderHeroMap(); });
  }

  function initLatePacketReplay() {
    const btn = $("late-replay-btn");
    if (!btn) return;
    btn.addEventListener("click", () => {
      const slider = $("bt-step");
      if (!slider) return;
      synthCue("late");
      toast("Replaying causal steps 18 → 66 as late packets arrive...", "fire");
      let i = 0;
      const run = () => {
        slider.value = String(i);
        if (typeof renderBeliefTruth === "function") renderBeliefTruth();
        synthCue("packet");
        i++;
        if (i <= 4) setTimeout(run, 520);
        else toast("Late packet replay complete — belief corrected without future leak.");
      };
      run();
    });
  }

  function initWildlifeSampleGallery() {
    const gal = $("wl-sample-gallery");
    if (!gal) return;
    gal.innerHTML = SAMPLES.map((s, idx) =>
      `<button class="wl-sample-card" data-sample="${idx}" type="button">
        <span style="font-size:28px;">${s.emoji}</span>
        <span>${s.species}</span>
        <small>DEMO · ${s.conf}%</small>
      </button>`
    ).join("");
    gal.querySelectorAll(".wl-sample-card").forEach((btn) => {
      btn.addEventListener("click", () => {
        const s = SAMPLES[Number(btn.dataset.sample)];
        if (!window.WildlifeModule) return;
        $("wl-img-species").value = s.species;
        $("wl-img-conf").value = String(s.conf);
        $("wl-img-assign-loc").checked = s.row !== null;
        $("wl-img-row").value = s.row !== null ? String(s.row) : "";
        $("wl-img-col").value = s.col !== null ? String(s.col) : "";
        window.WildlifeModule.loadSampleImage();
        synthCue("radar");
        setTimeout(() => window.WildlifeModule.runImageScan(), 80);
      });
    });
  }

  function initGlossaryTooltips() {
    document.querySelectorAll(".glossary-tip").forEach((el) => {
      el.setAttribute("tabindex", "0");
      const show = (evt) => {
        const txt = GLOSSARY[el.dataset.term];
        if (!txt) return;
        const rect = el.getBoundingClientRect();
        showTooltip({ clientX: rect.left, clientY: rect.bottom }, `<b>${el.dataset.term.toUpperCase()}</b><br>${txt}`);
      };
      el.addEventListener("mouseenter", show);
      el.addEventListener("focus", show);
      el.addEventListener("mouseleave", hideTooltip);
      el.addEventListener("blur", hideTooltip);
    });
  }

  function initJudgeDemoTour() {
    const card = $("tour-card");
    const startBtn = $("judge-demo-btn");
    if (!card || !startBtn) return;

    const showStep = () => {
      const s = TOUR_STEPS[tourIdx];
      $("tour-step-pill").textContent = `STEP ${tourIdx + 1} / ${TOUR_STEPS.length}`;
      $("tour-title").textContent = s.title;
      $("tour-body").textContent = s.body;
      $("tour-back-btn").disabled = tourIdx === 0;
      $("tour-next-btn").textContent = tourIdx === TOUR_STEPS.length - 1 ? "Finish ✓" : "Next →";
      if (typeof switchPage === "function") switchPage(s.page);
      card.classList.remove("hidden");
      synthCue("packet");
    };

    startBtn.addEventListener("click", () => { tourIdx = 0; showStep(); });
    $("tour-skip-btn").addEventListener("click", () => card.classList.add("hidden"));
    $("tour-back-btn").addEventListener("click", () => { if (tourIdx > 0) { tourIdx--; showStep(); } });
    $("tour-next-btn").addEventListener("click", () => {
      if (tourIdx < TOUR_STEPS.length - 1) { tourIdx++; showStep(); }
      else { card.classList.add("hidden"); toast("Judge Demo tour complete."); }
    });
  }

  function initReportsPanel() {
    const printBtn = $("rep-print-btn");
    if (printBtn) {
      printBtn.addEventListener("click", () => {
        const ts = new Date().toISOString();
        const o = state.overview || {};
        const c = state.containment || {};
        const hm = o.headline_metrics || {};
        const wlCount = window.WildlifeModule ? window.WildlifeModule.items.length : 0;
        const emgCount = window.EmergencyModule ? window.EmergencyModule.requests.length : 0;
        $("rep-preview-body").innerHTML = `
          <div class="geo-kv"><span>Generated At</span><strong>${ts}</strong></div>
          <div class="geo-kv"><span>Data Mode</span><strong>${o.data_label || "SYNTHETIC"}</strong></div>
          <div class="geo-kv"><span>Scenario / Step</span><strong>CAL01 / t=30 (300 min)</strong></div>
          <div class="geo-kv"><span>+60m Forecast AUC / Brier</span><strong>${hm.new_affected_6_auc ?? "N/A"} / ${hm.new_affected_6_brier ?? "N/A"}</strong></div>
          <div class="geo-kv"><span>Baseline vs Optimised Area</span><strong>${c.baseline?.mean_burned_area_ha ?? "—"} ha vs ${c.optimised?.mean_burned_area_ha ?? "—"} ha (${c.comparison?.mean_pct_improvement ?? "—"}%)</strong></div>
          <div class="geo-kv"><span>Paired Wins-Ties-Losses</span><strong>${hm.wins_ties_losses || "—"}</strong></div>
          <div class="geo-kv"><span>Wildlife Detections (DEMO)</span><strong>${wlCount}</strong></div>
          <div class="geo-kv"><span>Emergency Requests (IndexedDB)</span><strong>${emgCount}</strong></div>
          <p class="muted" style="margin-top:10px;"><strong>Limitations:</strong> All labelled checkpoints come from a single fire (CAL01), so CV metrics are optimistic. Wildlife CV/audio models and radio/mesh relay run in labelled DEMO/SIM mode.</p>`;
        synthCue("dispatch");
        setTimeout(() => window.print(), 220);
      });
    }

    const mBtn = $("rep-metrics-json");
    if (mBtn) mBtn.addEventListener("click", () => {
      const payload = { generated_at: new Date().toISOString(), scenario: "CAL01", data_mode: state.overview?.data_label || "SYNTHETIC", metrics: state.metrics };
      downloadBlob("fireline_metrics_report.json", JSON.stringify(payload, null, 2), "application/json");
      toast("Downloaded metrics JSON report.");
    });

    const wBtn = $("rep-wildlife-csv");
    if (wBtn) wBtn.addEventListener("click", () => {
      const items = window.WildlifeModule ? window.WildlifeModule.items : [];
      const rows = ["id,timestamp,species,method,confidence,row,col,status,demo_flag"];
      items.forEach((d) => rows.push(`${d.id},${d.timestamp},"${d.species}",${d.method},${d.confidence},${d.row ?? ""},${d.col ?? ""},"${d.status}",${d.demo ? "DEMO" : "REAL"}`));
      downloadBlob("fireline_wildlife_detections.csv", rows.join("\n"), "text/csv");
      toast("Downloaded Wildlife Detections CSV (offline).");
    });

    const eBtn = $("rep-emergency-csv");
    if (eBtn) eBtn.addEventListener("click", () => {
      const reqs = window.EmergencyModule ? window.EmergencyModule.requests : [];
      const rows = ["id,created_at,category,severity,people,location,status,delivery,assigned_unit,hospital_ack"];
      reqs.forEach((r) => rows.push(`${r.id},${r.createdAt},"${r.category}",${r.severity},${r.people},"${(r.locText || "").replace(/"/g, "'")}",${r.status},"${r.delivery}",${r.assignedUnit},${r.hospitalAck}`));
      downloadBlob("fireline_emergency_requests.csv", rows.join("\n"), "text/csv");
      toast("Downloaded Emergency Requests CSV (IndexedDB).");
    });
  }

  document.addEventListener("DOMContentLoaded", () => {
    setTimeout(() => {
      initBlackoutAndMotion();
      initLatePacketReplay();
      initWildlifeSampleGallery();
      initGlossaryTooltips();
      initJudgeDemoTour();
      initReportsPanel();
    }, 350);
  });
})();
