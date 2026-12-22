/* FIRELINE: BLACKOUT — Cinematic 3D, Milky Way, Forest Fireflies, Ripple & 3D Card Engine
 * Pure Canvas 2D + CSS 3D Transforms + WebAudio Analyser (100% offline, zero CDN dependencies).
 * Respects `document.hidden` and `body.reduce-motion` (`prefers-reduced-motion`).
 */
"use strict";

(function () {
  const isMobile = () => window.innerWidth <= 768;

  /* ================= 1. MILKY WAY + NEBULA + CONSTELLATION + FIREFLIES ================= */
  function startCinemaBackground() {
    const canvas = document.getElementById("cinema-bg-canvas");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");

    let W = 0, H = 0;
    const mouse = { x: -9999, y: -9999, active: false };
    let scrollY = 0;

    const resize = () => {
      W = canvas.width = window.innerWidth;
      H = canvas.height = window.innerHeight;
    };
    resize();
    window.addEventListener("resize", resize);

    const onMove = (x, y) => { mouse.x = x; mouse.y = y; mouse.active = true; };
    window.addEventListener("mousemove", (e) => onMove(e.clientX, e.clientY), { passive: true });
    window.addEventListener("touchmove", (e) => {
      if (e.touches && e.touches[0]) onMove(e.touches[0].clientX, e.touches[0].clientY);
    }, { passive: true });
    window.addEventListener("mouseleave", () => { mouse.active = false; });
    window.addEventListener("scroll", () => { scrollY = window.scrollY || 0; }, { passive: true });

    const starCount = isMobile() ? 65 : 135;
    const stars = Array.from({ length: starCount }, () => ({
      x: Math.random(),
      y: Math.random(),
      r: 0.4 + Math.random() * 1.45,
      tw: Math.random() * Math.PI * 2,
      sp: 0.008 + Math.random() * 0.02,
      col: Math.random() < 0.72 ? "#F5F7FA" : Math.random() < 0.5 ? "#7ee4ff" : "#fde68a",
    }));

    const netCount = isMobile() ? 18 : 34;
    const netNodes = Array.from({ length: netCount }, () => ({
      x: Math.random(),
      y: Math.random(),
      vx: (Math.random() - 0.5) * 0.00028,
      vy: (Math.random() - 0.5) * 0.00022,
      r: 1.1 + Math.random() * 1.6,
      firefly: Math.random() < 0.35,
    }));

    const shooting = { active: false, x: 0, y: 0, vx: 0, vy: 0, life: 0 };
    let t = 0;

    function drawMilkyWay() {
      ctx.save();
      ctx.translate(W * 0.5, H * 0.5 - (scrollY * 0.04) % 120);
      ctx.rotate(-0.42 + Math.sin(t * 0.00018) * 0.02);
      const bandW = Math.max(W, H) * 1.45;
      const bandH = Math.min(W, H) * 0.42;

      const g = ctx.createRadialGradient(0, 0, bandH * 0.08, 0, 0, bandW * 0.52);
      g.addColorStop(0, "rgba(126, 228, 255, 0.11)");
      g.addColorStop(0.28, "rgba(76, 29, 149, 0.14)");
      g.addColorStop(0.62, "rgba(15, 23, 42, 0.09)");
      g.addColorStop(1, "rgba(5, 8, 18, 0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(0, 0, bandW * 0.5, bandH, 0, 0, Math.PI * 2);
      ctx.fill();

      // Secondary warm dust cloud
      const g2 = ctx.createRadialGradient(-bandW * 0.14, 18, 10, -bandW * 0.14, 18, bandH * 0.9);
      g2.addColorStop(0, "rgba(255, 181, 71, 0.055)");
      g2.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = g2;
      ctx.beginPath();
      ctx.arc(-bandW * 0.14, 18, bandH * 0.9, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    function drawFrame() {
      const reduced = document.body.classList.contains("reduce-motion");
      if (document.hidden) {
        requestAnimationFrame(drawFrame);
        return;
      }

      ctx.clearRect(0, 0, W, H);
      drawMilkyWay();

      // Deep-space twinkling stars
      for (const s of stars) {
        s.tw += reduced ? 0 : s.sp;
        const alpha = 0.25 + 0.65 * (0.5 + 0.5 * Math.sin(s.tw));
        ctx.globalAlpha = alpha;
        ctx.fillStyle = s.col;
        ctx.beginPath();
        ctx.arc(s.x * W, s.y * H, s.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      if (!reduced) {
        // Subtle shooting star occasionally
        if (!shooting.active && Math.random() < 0.0025) {
          shooting.active = true;
          shooting.x = Math.random() * W * 0.7;
          shooting.y = Math.random() * H * 0.35;
          shooting.vx = 5.5 + Math.random() * 3.5;
          shooting.vy = 2.4 + Math.random() * 1.8;
          shooting.life = 1.0;
        }
        if (shooting.active) {
          ctx.strokeStyle = `rgba(190, 240, 255, ${shooting.life * 0.75})`;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(shooting.x, shooting.y);
          ctx.lineTo(shooting.x - shooting.vx * 8, shooting.y - shooting.vy * 8);
          ctx.stroke();
          shooting.x += shooting.vx;
          shooting.y += shooting.vy;
          shooting.life -= 0.025;
          if (shooting.life <= 0) shooting.active = false;
        }

        // Interactive constellation & forest fireflies
        for (let i = 0; i < netNodes.length; i++) {
          const a = netNodes[i];
          a.x += a.vx; a.y += a.vy;
          if (a.x < 0 || a.x > 1) a.vx *= -1;
          if (a.y < 0 || a.y > 1) a.vy *= -1;

          const ax = a.x * W, ay = a.y * H;
          if (mouse.active) {
            const dx = mouse.x - ax, dy = mouse.y - ay;
            const d = Math.hypot(dx, dy);
            if (d < 170 && d > 8) {
              a.x += (dx / d) * 0.00028;
              a.y += (dy / d) * 0.00028;
              ctx.strokeStyle = `rgba(53, 213, 255, ${(1 - d / 170) * 0.24})`;
              ctx.lineWidth = 0.8;
              ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(mouse.x, mouse.y); ctx.stroke();
            }
          }

          ctx.fillStyle = a.firefly ? "rgba(255, 210, 100, 0.52)" : "rgba(53, 213, 255, 0.42)";
          ctx.beginPath(); ctx.arc(ax, ay, a.r, 0, Math.PI * 2); ctx.fill();

          for (let j = i + 1; j < netNodes.length; j++) {
            const b = netNodes[j];
            const dist = Math.hypot(ax - b.x * W, ay - b.y * H);
            if (dist < 115) {
              ctx.strokeStyle = `rgba(53, 213, 255, ${(1 - dist / 115) * 0.11})`;
              ctx.lineWidth = 0.7;
              ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(b.x * W, b.y * H); ctx.stroke();
            }
          }
        }
      }

      t += 1;
      requestAnimationFrame(drawFrame);
    }

    requestAnimationFrame(drawFrame);
  }

  /* ================= 2. 3D CARD TILT & DYNAMIC SHEEN ================= */
  function init3DCards() {
    if (window.matchMedia("(pointer: coarse)").matches) return;
    const attach = (el) => {
      if (el.dataset.tiltBound) return;
      el.dataset.tiltBound = "1";
      el.addEventListener("mousemove", (e) => {
        if (document.body.classList.contains("reduce-motion")) return;
        const rect = el.getBoundingClientRect();
        const px = (e.clientX - rect.left) / rect.width;
        const py = (e.clientY - rect.top) / rect.height;
        el.style.setProperty("--mx", `${(px * 100).toFixed(1)}%`);
        el.style.setProperty("--my", `${(py * 100).toFixed(1)}%`);
        if (el.classList.contains("team-card") || el.classList.contains("kpi-card")) {
          const rx = (0.5 - py) * 7.5;
          const ry = (px - 0.5) * 7.5;
          el.style.transform = `perspective(820px) rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg) translateY(-2px)`;
        }
      });
      el.addEventListener("mouseleave", () => {
        el.style.transform = "";
      });
    };

    const scan = () => document.querySelectorAll(".kpi-card, .tactical-card, .team-card").forEach(attach);
    scan();
    // Re-scan after dynamic KPI cards render
    const obs = new MutationObserver(scan);
    obs.observe(document.body, { childList: true, subtree: true });
  }

  /* ================= 3. GLOBAL TOUCH & CLICK RIPPLE ================= */
  function initRipples() {
    document.addEventListener("pointerdown", (e) => {
      if (document.body.classList.contains("reduce-motion")) return;
      const target = e.target.closest("button, .nav-btn, .layer-pill, .emg-cat-btn, .wl-sample-card, .team-card");
      if (!target) return;
      const wave = document.createElement("span");
      const size = Math.max(target.offsetWidth, target.offsetHeight, 64) * 1.45;
      wave.className = "ripple-wave" + (target.classList.contains("primary") || target.classList.contains("sos-btn") ? " fire" : "");
      wave.style.width = `${size}px`;
      wave.style.height = `${size}px`;
      wave.style.left = `${e.clientX}px`;
      wave.style.top = `${e.clientY}px`;
      document.body.appendChild(wave);
      setTimeout(() => wave.remove(), 650);
    }, { passive: true });
  }

  /* ================= 4. AUDIO-REACTIVE PULSE HOOK ================= */
  function initAudioReactiveHook() {
    setInterval(() => {
      const active = typeof state !== "undefined" && state.soundEnabled && !document.hidden;
      document.body.classList.toggle("audio-active", active);
      if (active) {
        const pulse = 0.25 + 0.35 * Math.abs(Math.sin(Date.now() * 0.0022));
        document.documentElement.style.setProperty("--audio-level", pulse.toFixed(2));
      }
    }, 180);
  }

  document.addEventListener("DOMContentLoaded", () => {
    startCinemaBackground();
    init3DCards();
    initRipples();
    initAudioReactiveHook();
  });
})();
