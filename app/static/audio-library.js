/* WILDLIFE ANIMAL SOUND LIBRARY & REAL RECORDER
 * - Plays genuine local audio files from /static/audio/<file>.mp3 ONLY.
 * - If a file is missing locally, clearly displays UNAVAILABLE — NEVER fakes animal audio with tones.
 * - Connects real playback, uploaded WAV/MP3/OGG, and recorded mic audio to glowing green/cyan waveform.
 */
"use strict";

(function () {
  const LIBRARY = [
    { id: "elephant", name: "Elephant", emoji: "🐘", type: "Trumpet / Rumble", file: "/static/audio/elephant_call.mp3" },
    { id: "deer", name: "Deer", emoji: "🦌", type: "Alarm Bark / Call", file: "/static/audio/deer_call.mp3" },
    { id: "tiger", name: "Tiger", emoji: "🐅", type: "Roar / Territorial Call", file: "/static/audio/tiger_call.mp3" },
    { id: "leopard", name: "Leopard", emoji: "🐆", type: "Sawing Call / Growl", file: "/static/audio/leopard_call.mp3" },
    { id: "bear", name: "Bear", emoji: "🐻", type: "Vocalisation / Grunt", file: "/static/audio/bear_call.mp3" },
    { id: "monkey", name: "Monkey", emoji: "🐒", type: "Troop / Alarm Call", file: "/static/audio/monkey_call.mp3" },
    { id: "wild_boar", name: "Wild Boar", emoji: "🐗", type: "Grunt / Snort", file: "/static/audio/wild_boar_call.mp3" },
    { id: "birds", name: "Birds", emoji: "🦜", type: "Forest Bird Call", file: "/static/audio/bird_call.mp3" },
  ];

  const fmt = (sec) => {
    if (!isFinite(sec) || sec < 0) return "00:00";
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  };

  let activeAudio = null;
  let activeCardId = null;
  let audioCtx = null;
  let analyser = null;
  let vizRAF = null;
  let connectedNodes = new WeakSet();

  function ensureVisualizer(audioEl, label) {
    const canvas = document.getElementById("wl-aud-canvas");
    if (!canvas) return;
    const nowLbl = document.getElementById("wl-aud-now-playing");
    if (nowLbl) nowLbl.textContent = "Active audio: " + label;

    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === "suspended") audioCtx.resume();
      if (!connectedNodes.has(audioEl)) {
        const src = audioCtx.createMediaElementSource(audioEl);
        analyser = audioCtx.createAnalyser();
        analyser.fftSize = 128;
        src.connect(analyser);
        analyser.connect(audioCtx.destination);
        connectedNodes.add(audioEl);
      }
    } catch (_) {
      analyser = null;
    }

    const ctx = canvas.getContext("2d");
    const buf = analyser ? new Uint8Array(analyser.frequencyBinCount) : null;
    if (vizRAF) cancelAnimationFrame(vizRAF);

    const draw = () => {
      const W = canvas.width, H = canvas.height;
      ctx.fillStyle = "#060b12";
      ctx.fillRect(0, 0, W, H);

      // Subtle glowing center line
      ctx.strokeStyle = "rgba(53,213,255,0.22)";
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(0, H / 2); ctx.lineTo(W, H / 2); ctx.stroke();

      const grad = ctx.createLinearGradient(0, 0, W, 0);
      grad.addColorStop(0, "#10B981");
      grad.addColorStop(0.5, "#35D5FF");
      grad.addColorStop(1, "#10B981");

      if (analyser && buf && !audioEl.paused && !audioEl.ended) {
        analyser.getByteFrequencyData(buf);
        const bw = W / buf.length;
        ctx.save();
        ctx.shadowColor = "#35D5FF";
        ctx.shadowBlur = 10;
        for (let i = 0; i < buf.length; i++) {
          const val = buf[i] / 255;
          const bh = Math.max(3, val * (H * 0.8));
          ctx.fillStyle = grad;
          ctx.fillRect(i * bw + 1, (H - bh) / 2, Math.max(2, bw - 2), bh);
        }
        ctx.restore();
      } else {
        ctx.fillStyle = "#8B9BB4";
        ctx.font = "11px ui-monospace, monospace";
        ctx.textAlign = "center";
        ctx.fillText(audioEl.paused ? "Paused — press Play to animate live waveform" : "Playback ended", W / 2, H / 2 - 8);
        ctx.textAlign = "left";
      }

      const tm = document.getElementById("wl-aud-time");
      if (tm) tm.textContent = `${fmt(audioEl.currentTime)} / ${fmt(audioEl.duration)}`;

      if (!audioEl.paused && !audioEl.ended) {
        vizRAF = requestAnimationFrame(draw);
      }
    };
    draw();
  }

  async function checkExists(url) {
    try {
      const res = await fetch(url, { method: "HEAD" });
      return res.ok;
    } catch (_) {
      return false;
    }
  }

  async function renderSoundLibrary() {
    const grid = document.getElementById("wl-sound-library");
    if (!grid) return;

    const availability = await Promise.all(LIBRARY.map((item) => checkExists(item.file)));
    grid.innerHTML = LIBRARY.map((item, idx) => {
      const ok = availability[idx];
      return `
        <div class="sound-card ${ok ? "" : "is-missing"}" id="sc-${item.id}">
          <div class="sc-head">
            <div class="sc-title"><span class="sc-emoji">${item.emoji}</span><span>${item.name}</span></div>
            <span class="pill ${ok ? "pill-green" : "pill-amber"}">${ok ? "READY" : "UNAVAILABLE"}</span>
          </div>
          <div class="sc-type">${item.type}</div>
          ${ok ? `
            <input type="range" class="sc-progress" id="scp-${item.id}" min="0" max="100" value="0" aria-label="${item.name} playback progress" />
            <div class="sc-controls">
              <button type="button" class="btn primary" id="scplay-${item.id}">▶ Play</button>
              <button type="button" class="btn" id="screp-${item.id}" title="Replay">↺</button>
              <input type="range" class="sc-vol" id="scvol-${item.id}" min="0" max="100" value="80" title="Volume" aria-label="${item.name} volume" />
              <span class="sc-time" id="sctime-${item.id}">00:00</span>
            </div>
            <audio id="scaud-${item.id}" src="${item.file}" preload="metadata"></audio>
          ` : `
            <div class="sc-unavail">No audio file found. Add a legal CC0/PD recording at <code>${item.file}</code>.</div>
            <div class="sc-controls">
              <button type="button" class="btn" disabled>Play Unavailable</button>
            </div>
          `}
        </div>`;
    }).join("");

    LIBRARY.forEach((item, idx) => {
      if (!availability[idx]) return;
      const aud = document.getElementById(`scaud-${item.id}`);
      const playBtn = document.getElementById(`scplay-${item.id}`);
      const repBtn = document.getElementById(`screp-${item.id}`);
      const prog = document.getElementById(`scp-${item.id}`);
      const vol = document.getElementById(`scvol-${item.id}`);
      const tm = document.getElementById(`sctime-${item.id}`);
      const card = document.getElementById(`sc-${item.id}`);

      aud.volume = 0.8;
      vol.addEventListener("input", () => { aud.volume = Number(vol.value) / 100; });
      prog.addEventListener("input", () => {
        if (isFinite(aud.duration) && aud.duration > 0) aud.currentTime = (Number(prog.value) / 100) * aud.duration;
      });
      aud.addEventListener("timeupdate", () => {
        if (isFinite(aud.duration) && aud.duration > 0) prog.value = String((aud.currentTime / aud.duration) * 100);
        tm.textContent = `${fmt(aud.currentTime)} / ${fmt(aud.duration)}`;
      });
      aud.addEventListener("ended", () => {
        playBtn.textContent = "▶ Play";
        card.classList.remove("is-playing");
      });

      const stopOther = () => {
        if (activeAudio && activeAudio !== aud) {
          activeAudio.pause();
          const prevBtn = document.getElementById(`scplay-${activeCardId}`);
          const prevCard = document.getElementById(`sc-${activeCardId}`);
          if (prevBtn) prevBtn.textContent = "▶ Play";
          if (prevCard) prevCard.classList.remove("is-playing");
        }
      };

      playBtn.addEventListener("click", () => {
        stopOther();
        if (aud.paused) {
          aud.play().then(() => {
            activeAudio = aud; activeCardId = item.id;
            playBtn.textContent = "⏸ Pause";
            card.classList.add("is-playing");
            ensureVisualizer(aud, `${item.name} — ${item.type}`);
          }).catch(() => toast(`Could not play ${item.name} audio.`));
        } else {
          aud.pause();
          playBtn.textContent = "▶ Play";
          card.classList.remove("is-playing");
        }
      });

      repBtn.addEventListener("click", () => {
        stopOther();
        aud.currentTime = 0;
        aud.play().then(() => {
          activeAudio = aud; activeCardId = item.id;
          playBtn.textContent = "⏸ Pause";
          card.classList.add("is-playing");
          ensureVisualizer(aud, `${item.name} — ${item.type}`);
        }).catch(() => {});
      });
    });
  }

  function wireUploadAndRecorder() {
    const player = document.getElementById("wl-aud-player");
    const audInput = document.getElementById("wl-aud-input");
    if (audInput && player) {
      audInput.addEventListener("change", (e) => {
        const f = e.target.files[0]; if (!f) return;
        const url = URL.createObjectURL(f);
        player.src = url;
        player.classList.remove("hidden");
        player.controls = true;
        player.onplay = () => ensureVisualizer(player, f.name + " (Uploaded)");
        const st = document.getElementById("wl-aud-status");
        if (st) st.textContent = `Uploaded "${f.name}" — ready to play locally. Select category & log detection [DEMO].`;
      });
    }

    // Real MediaRecorder for Record Mic / Stop / Replay
    const recBtn = document.getElementById("wl-rec-btn");
    const repRecBtn = document.getElementById("wl-rec-play-btn");
    const recSt = document.getElementById("wl-rec-status");
    if (!recBtn) return;

    let mediaRec = null;
    let chunks = [];
    let recUrl = null;
    let recStream = null;

    recBtn.addEventListener("click", async () => {
      if (mediaRec && mediaRec.state === "recording") {
        mediaRec.stop();
        if (recStream) recStream.getTracks().forEach((t) => t.stop());
        recBtn.textContent = "● Record Mic";
        if (recSt) recSt.textContent = "Recording saved locally — click Replay.";
        return;
      }
      if (!navigator.mediaDevices || !window.MediaRecorder) {
        if (recSt) recSt.textContent = "Recording not supported in this browser.";
        return;
      }
      try {
        recStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        chunks = [];
        mediaRec = new MediaRecorder(recStream);
        mediaRec.ondataavailable = (ev) => { if (ev.data && ev.data.size > 0) chunks.push(ev.data); };
        mediaRec.onstop = () => {
          const blob = new Blob(chunks, { type: "audio/webm" });
          if (recUrl) URL.revokeObjectURL(recUrl);
          recUrl = URL.createObjectURL(blob);
          if (player) {
            player.src = recUrl;
            player.classList.remove("hidden");
            player.controls = true;
            player.onplay = () => ensureVisualizer(player, "Recorded Mic Audio");
          }
          if (repRecBtn) repRecBtn.classList.remove("hidden");
        };
        mediaRec.start();
        recBtn.textContent = "■ Stop Recording";
        if (recSt) recSt.textContent = "Recording real microphone audio locally...";
      } catch (err) {
        if (recSt) recSt.textContent = "Mic permission denied: " + err.message;
      }
    });

    if (repRecBtn && player) {
      repRecBtn.addEventListener("click", () => {
        if (!recUrl) return;
        player.src = recUrl;
        player.currentTime = 0;
        player.play().then(() => ensureVisualizer(player, "Recorded Mic Audio")).catch(() => {});
      });
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    renderSoundLibrary();
    wireUploadAndRecorder();
  });
})();
