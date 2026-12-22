/* FIRELINE: BLACKOUT — 3D Holographic Sector Globe, Magnetic Buttons, Cursor Halo & Ambience
 * 100% offline pure Canvas 3D projection + WebAudio API (zero external CDNs).
 * Projects real CAL01 burning/affected points onto a rotating interactive 3D wireframe sphere.
 * Ambient sound synthesizer is OFF by default and clearly distinct from real animal calls.
 */
"use strict";

(function () {
  /* ================= 1. INTERACTIVE 3D HOLOGRAPHIC SECTOR GLOBE ================= */
  function initHoloGlobe() {
    const canvas = document.getElementById("holo-globe-canvas");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");

    let rotY = 0.45, rotX = 0.38;
    let dragging = false, lx = 0, ly = 0;

    canvas.addEventListener("pointerdown", (e) => {
      dragging = true; lx = e.clientX; ly = e.clientY;
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      rotY += (e.clientX - lx) * 0.008;
      rotX = Math.max(-1.1, Math.min(1.1, rotX + (e.clientY - ly) * 0.008));
      lx = e.clientX; ly = e.clientY;
    });
    canvas.addEventListener("pointerup", () => { dragging = false; });
    canvas.addEventListener("pointercancel", () => { dragging = false; });

    function project(x, y, z, cx, cy, R) {
      const cy1 = Math.cos(rotY), sy1 = Math.sin(rotY);
      const x1 = x * cy1 - z * sy1;
      const z1 = x * sy1 + z * cy1;
      const cx1 = Math.cos(rotX), sx1 = Math.sin(rotX);
      const y2 = y * cx1 - z1 * sx1;
      const z2 = y * sx1 + z1 * cx1;
      const persp = 2.6 / (2.6 - z2 * 0.55);
      return { sx: cx + x1 * R * persp, sy: cy + y2 * R * persp, z: z2, s: persp };
    }

    function draw() {
      if (document.hidden) { requestAnimationFrame(draw); return; }
      const reduced = document.body.classList.contains("reduce-motion");
      if (!dragging && !reduced) rotY += 0.0065;

      const W = canvas.width, H = canvas.height, cx = W / 2, cy = H / 2, R = Math.min(W, H) * 0.38;
      ctx.clearRect(0, 0, W, H);

      // Volumetric outer aura
      const aura = ctx.createRadialGradient(cx, cy, R * 0.45, cx, cy, R * 1.45);
      aura.addColorStop(0, "rgba(53,213,255,0.16)");
      aura.addColorStop(0.55, "rgba(16,185,129,0.08)");
      aura.addColorStop(1, "rgba(6,10,18,0)");
      ctx.fillStyle = aura; ctx.beginPath(); ctx.arc(cx, cy, R * 1.45, 0, Math.PI * 2); ctx.fill();

      // Latitude wireframe rings
      ctx.lineWidth = 0.85;
      for (let lat = -60; lat <= 60; lat += 30) {
        const phi = (lat * Math.PI) / 180;
        const rLat = Math.cos(phi), yLat = Math.sin(phi);
        ctx.strokeStyle = lat === 0 ? "rgba(53,213,255,0.42)" : "rgba(53,213,255,0.18)";
        ctx.beginPath();
        for (let lon = 0; lon <= 360; lon += 12) {
          const th = (lon * Math.PI) / 180;
          const p = project(rLat * Math.cos(th), yLat, rLat * Math.sin(th), cx, cy, R);
          lon === 0 ? ctx.moveTo(p.sx, p.sy) : ctx.lineTo(p.sx, p.sy);
        }
        ctx.stroke();
      }

      // Longitude meridians
      ctx.strokeStyle = "rgba(16,185,129,0.18)";
      for (let lon = 0; lon < 180; lon += 30) {
        const th = (lon * Math.PI) / 180;
        ctx.beginPath();
        for (let lat = 0; lat <= 360; lat += 12) {
          const phi = (lat * Math.PI) / 180;
          const p = project(Math.cos(phi) * Math.cos(th), Math.sin(phi), Math.cos(phi) * Math.sin(th), cx, cy, R);
          lat === 0 ? ctx.moveTo(p.sx, p.sy) : ctx.lineTo(p.sx, p.sy);
        }
        ctx.stroke();
      }

      // Project real CAL01_30 fire cells onto the 3D sphere surface
      const g = (typeof state !== "undefined" && state.gridCache) ? state.gridCache["CAL01_30"] : null;
      if (g && g.belief && g.belief.p_affected) {
        const pAff = g.belief.p_affected, pBurn = g.belief.p_burning;
        for (let r = 0; r < 64; r += 2) {
          for (let c = 0; c < 64; c += 2) {
            const idx = r * 64 + c;
            const aff = pAff[idx], brn = pBurn[idx];
            if (aff < 0.25 && brn < 0.12) continue;
            const lat = ((r / 63) - 0.5) * 1.9;
            const lon = ((c / 63) - 0.5) * 2.4;
            const x = Math.cos(lat) * Math.sin(lon);
            const y = Math.sin(lat);
            const z = Math.cos(lat) * Math.cos(lon);
            const p = project(x, y, z, cx, cy, R);
            if (p.z < -0.25) continue;
            ctx.fillStyle = brn > 0.3 ? `rgba(255,68,37,${0.55 + p.z * 0.4})` : `rgba(255,181,71,${0.32 + p.z * 0.35})`;
            ctx.beginPath();
            ctx.arc(p.sx, p.sy, (brn > 0.3 ? 2.4 : 1.5) * p.s, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      // Outer rim
      ctx.strokeStyle = "rgba(53,213,255,0.48)";
      ctx.lineWidth = 1.1;
      ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.stroke();

      requestAnimationFrame(draw);
    }
    requestAnimationFrame(draw);
  }

  /* ================= 2. SUBTLE CURSOR HALO & MAGNETIC BUTTONS ================= */
  function initCursorAndMagnetics() {
    if (window.matchMedia("(pointer: coarse)").matches) return;
    const halo = document.getElementById("cursor-halo");
    window.addEventListener("mousemove", (e) => {
      document.body.classList.add("has-pointer");
      if (halo) {
        halo.style.left = `${e.clientX}px`;
        halo.style.top = `${e.clientY}px`;
      }
    }, { passive: true });
    document.addEventListener("mouseleave", () => document.body.classList.remove("has-pointer"));

    document.querySelectorAll(".btn.primary, .enter-cc-btn").forEach((btn) => {
      btn.addEventListener("mousemove", (e) => {
        if (document.body.classList.contains("reduce-motion")) return;
        const r = btn.getBoundingClientRect();
        const dx = (e.clientX - (r.left + r.width / 2)) * 0.14;
        const dy = (e.clientY - (r.top + r.height / 2)) * 0.18;
        btn.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`;
      });
      btn.addEventListener("mouseleave", () => { btn.style.transform = ""; });
    });
  }

  /* ================= 3. SYNTHESIZED AMBIENCE MIXER (OFF BY DEFAULT) ================= */
  function initAmbienceMixer() {
    const btn = document.getElementById("amb-toggle-btn");
    const wVol = document.getElementById("amb-wind-vol");
    const sVol = document.getElementById("amb-space-vol");
    if (!btn) return;

    let on = false, actx = null, windGain = null, spaceGain = null;

    function startAudio() {
      actx = new (window.AudioContext || window.webkitAudioContext)();
      // Gentle filtered pink-ish noise for wind
      const bufSize = actx.sampleRate * 2;
      const buf = actx.createBuffer(1, bufSize, actx.sampleRate);
      const data = buf.getChannelData(0);
      let last = 0;
      for (let i = 0; i < bufSize; i++) {
        const white = Math.random() * 2 - 1;
        data[i] = (last + 0.02 * white) / 1.02;
        last = data[i];
      }
      const noise = actx.createBufferSource();
      noise.buffer = buf; noise.loop = true;
      const filter = actx.createBiquadFilter();
      filter.type = "lowpass"; filter.frequency.value = 340;
      windGain = actx.createGain();
      windGain.gain.value = (Number(wVol.value) / 100) * 0.14;
      noise.connect(filter); filter.connect(windGain); windGain.connect(actx.destination);
      noise.start();

      // Subtle low cosmic drone
      const osc = actx.createOscillator();
      osc.type = "sine"; osc.frequency.value = 62;
      spaceGain = actx.createGain();
      spaceGain.gain.value = (Number(sVol.value) / 100) * 0.035;
      osc.connect(spaceGain); spaceGain.connect(actx.destination);
      osc.start();
    }

    function stopAudio() {
      if (actx) { actx.close().catch(() => {}); actx = null; windGain = null; spaceGain = null; }
    }

    btn.addEventListener("click", () => {
      on = !on;
      if (on) {
        try { startAudio(); } catch (_) {}
        btn.textContent = "🌿 Ambience: ON";
        btn.classList.add("primary");
        if (typeof toast === "function") toast("Synthesized wind/cosmic ambience enabled.");
      } else {
        stopAudio();
        btn.textContent = "🌿 Ambience: OFF";
        btn.classList.remove("primary");
      }
    });

    if (wVol) wVol.addEventListener("input", () => { if (windGain) windGain.gain.value = (Number(wVol.value) / 100) * 0.14; });
    if (sVol) sVol.addEventListener("input", () => { if (spaceGain) spaceGain.gain.value = (Number(sVol.value) / 100) * 0.035; });
  }

  /* ================= 4. PROGRESSIVE SCROLL REVEAL ================= */
  function initScrollReveal() {
    if (!("IntersectionObserver" in window)) return;
    const io = new IntersectionObserver((entries) => {
      entries.forEach((en) => {
        if (en.isIntersecting) {
          en.target.classList.add("is-visible");
          io.unobserve(en.target);
        }
      });
    }, { threshold: 0.06 });

    document.querySelectorAll(".main-content .card").forEach((c) => {
      c.classList.add("scroll-reveal");
      // Make already-active cards immediately visible
      if (c.closest(".page.active")) c.classList.add("is-visible");
      io.observe(c);
    });
  }

  document.addEventListener("DOMContentLoaded", () => {
    setTimeout(() => {
      initHoloGlobe();
      initCursorAndMagnetics();
      initAmbienceMixer();
      initScrollReveal();
    }, 280);
  });
})();
