/* MODULE 2: Offline Emergency Communication & Disaster Response
 * - Real IndexedDB persistence (fireline_emergency_db) for requests & chat messages.
 * - Honest connectivity states (NEVER falsely shows offline messages as delivered).
 * - Clearly labelled DEMO / SIMULATED local relay & hospital acknowledgement flow.
 */
"use strict";

const EMG_DB_NAME = "fireline_emergency_db";
const EMG_DB_VER = 1;

window.EmergencyModule = {
  db: null,
  requests: [],
  messages: [],
  simLan: false,
  lastSync: null,

  openDB() {
    return new Promise((resolve) => {
      if (!window.indexedDB) return resolve(null);
      const req = indexedDB.open(EMG_DB_NAME, EMG_DB_VER);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains("requests")) db.createObjectStore("requests", { keyPath: "id" });
        if (!db.objectStoreNames.contains("messages")) db.createObjectStore("messages", { keyPath: "id" });
      };
      req.onsuccess = (e) => { this.db = e.target.result; resolve(this.db); };
      req.onerror = () => resolve(null);
    });
  },

  async idbPut(store, obj) {
    if (!this.db) return;
    return new Promise((resolve) => {
      const tx = this.db.transaction(store, "readwrite");
      tx.objectStore(store).put(obj);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  },

  async idbGetAll(store) {
    if (!this.db) return [];
    return new Promise((resolve) => {
      const tx = this.db.transaction(store, "readonly");
      const req = tx.objectStore(store).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => resolve([]);
    });
  },

  async load() {
    await this.openDB();
    this.requests = await this.idbGetAll("requests");
    this.messages = await this.idbGetAll("messages");
    this.requests.sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
    this.messages.sort((a, b) => (a.createdAt || "").localeCompare(b.createdAt || ""));
    if (this.requests.length === 0) {
      const demo = {
        id: "EMG-DEMO-1", category: "MEDICAL EMERGENCY", severity: "HIGH",
        desc: "DEMO: Smoke inhalation reported near access road — requires hospital ACK.",
        people: 2, locText: "Sector B Access Road [DEMO]", row: 35, col: 28,
        status: "New", hospitalAck: false, assignedUnit: "Unassigned",
        delivery: "QUEUED", demo: true, createdAt: new Date().toISOString(),
      };
      this.requests.push(demo);
      await this.idbPut("requests", demo);
    }
    if (typeof window.refreshUnifiedIntel === "function") window.refreshUnifiedIntel();
  },

  updateConnectivityUI() {
    const online = navigator.onLine;
    const queued = this.requests.filter((r) => r.delivery === "QUEUED").length + this.messages.filter((m) => m.delivery === "QUEUED").length;
    const dot = $("emg-conn-dot"), title = $("emg-conn-title"), sub = $("emg-conn-sub");
    if (!dot) return;
    if (this.simLan) {
      dot.className = "conn-dot yellow";
      title.textContent = "LOCAL NETWORK [SIMULATED LAN / DEMO]";
    } else if (!online) {
      dot.className = queued > 0 ? "conn-dot orange" : "conn-dot";
      title.textContent = queued > 0 ? "OFFLINE — MESSAGES QUEUED LOCALLY" : "OFFLINE — NO COMMUNICATION PATH";
    } else if (queued > 0) {
      dot.className = "conn-dot orange";
      title.textContent = "ONLINE — PENDING QUEUE (NO SERVER RELAY)";
    } else {
      dot.className = "conn-dot green";
      title.textContent = "INTERNET CONNECTED (BROWSER READY)";
    }
    sub.textContent = `IndexedDB persisted · Pending: ${queued} · Last sync: ${this.lastSync ? new Date(this.lastSync).toLocaleTimeString() : "none (local only)"}`;
    const pc = $("emg-pending-count");
    if (pc) pc.textContent = `${queued} queued`;
  },

  async createRequest(data) {
    const delivery = this.simLan ? "SENT TO LOCAL DEVICE [SIM]" : "QUEUED";
    const req = {
      id: "EMG-" + Date.now().toString().slice(-5),
      ...data,
      status: "New",
      hospitalAck: false,
      assignedUnit: "Unassigned",
      delivery,
      createdAt: new Date().toISOString(),
    };
    this.requests.unshift(req);
    await this.idbPut("requests", req);
    if (typeof window.refreshUnifiedIntel === "function") window.refreshUnifiedIntel();
    this.render();
    toast(`${req.category} saved to IndexedDB (${delivery}).`, "fire");
  },

  async relayQueued() {
    if (!this.simLan) {
      toast("Enable 'Simulate Local Network [DEMO]' first — no real radio/mesh gateway attached.", "fire");
      return;
    }
    let count = 0;
    for (const r of this.requests) {
      if (r.delivery === "QUEUED" || r.delivery.startsWith("SENT TO LOCAL")) {
        r.delivery = "RELAYED [SIM]"; await this.idbPut("requests", r); count++;
      }
    }
    for (const m of this.messages) {
      if (m.delivery === "QUEUED" || m.delivery.startsWith("SENT TO LOCAL")) {
        m.delivery = "DELIVERED [SIM]"; await this.idbPut("messages", m); count++;
      }
    }
    this.lastSync = Date.now();
    this.render();
    toast(`Simulated local relay updated ${count} queued item(s).`);
  },

  async sendChat() {
    const inp = $("emg-chat-input"), text = inp.value.trim();
    if (!text) return;
    const role = $("emg-chat-role").value;
    const msg = {
      id: "MSG-" + Date.now(),
      role, text,
      delivery: this.simLan ? "SENT TO LOCAL DEVICE [SIM]" : "QUEUED",
      createdAt: new Date().toISOString(),
    };
    this.messages.push(msg);
    await this.idbPut("messages", msg);
    inp.value = "";
    this.render();
    toast(`Message stored locally (${msg.delivery}).`);
  },

  async updateReq(id, patch) {
    const r = this.requests.find((x) => x.id === id);
    if (!r) return;
    Object.assign(r, patch);
    await this.idbPut("requests", r);
    if (typeof window.refreshUnifiedIntel === "function") window.refreshUnifiedIntel();
    this.render();
    toast(`Updated ${id} → ${r.status}`);
  },

  drawEmergencyMap() {
    const mc = $("canvas-emg-map"), g = state.gridCache["CAL01_30"];
    if (!mc || !g || !state.terrain) return;
    const ctx = mc.getContext("2d"), w = mc.width, h = mc.height, cw = w / 64, ch = h / 64;
    for (let r = 0; r < 64; r++) {
      for (let c = 0; c < 64; c++) {
        const idx = r * 64 + c;
        if (state.terrain.burnable[idx] === 0) ctx.fillStyle = "#16356b";
        else if (g.belief.p_burning[idx] > 0.30) ctx.fillStyle = "#FF3030";
        else if (g.belief.p_affected[idx] > 0.50) ctx.fillStyle = "#323741";
        else ctx.fillStyle = `rgb(12,${Math.floor(20 + state.terrain.fuel[idx] * 24)},26)`;
        ctx.fillRect(c * cw, r * ch, Math.ceil(cw), Math.ceil(ch));
      }
    }
    // Demo hospital base marker
    ctx.fillStyle = "#10B981"; ctx.fillRect(6 * cw - 5, 52 * ch - 5, 10, 10);
    ctx.font = "bold 9px ui-monospace, monospace"; ctx.fillText("HOSP [DEMO]", 6 * cw + 8, 52 * ch + 3);

    // Fire units from real containment replay
    const units = state.containment?.replay?.optimised?.[0]?.units || [];
    units.forEach((u) => {
      const ux = (u.col + 0.5) * cw, uy = (u.row + 0.5) * ch;
      ctx.beginPath(); ctx.arc(ux, uy, 4.5, 0, Math.PI * 2); ctx.fillStyle = "#35D5FF"; ctx.fill();
    });

    // Verified / operator-assigned emergency pins
    this.requests.forEach((rq) => {
      if (rq.row === null || rq.col === null || isNaN(rq.row) || isNaN(rq.col)) return;
      const rx = (Number(rq.col) + 0.5) * cw, ry = (Number(rq.row) + 0.5) * ch;
      ctx.beginPath(); ctx.arc(rx, ry, 10, 0, Math.PI * 2); ctx.fillStyle = "rgba(255,181,71,0.28)"; ctx.fill();
      ctx.beginPath(); ctx.arc(rx, ry, 5, 0, Math.PI * 2); ctx.fillStyle = "#FFB547"; ctx.fill();
      ctx.fillStyle = "#fff"; ctx.font = "bold 9px ui-monospace, monospace";
      ctx.fillText(rq.id, rx + 7, ry + 3);
    });
  },

  render() {
    this.updateConnectivityUI();
    const chat = $("emg-chat-log");
    if (chat) {
      chat.innerHTML = this.messages.length === 0
        ? `<div class="muted" style="text-align:center;margin:auto;">No messages yet. Type below to queue an offline message in IndexedDB.</div>`
        : this.messages.map((m) => `<div class="chat-msg ${m.role}"><div class="chat-meta"><strong>${m.role}</strong><span>${new Date(m.createdAt).toLocaleTimeString()} · <code>${m.delivery}</code></span></div><div>${m.text}</div></div>`).join("");
      chat.scrollTop = chat.scrollHeight;
    }

    const ft = $("emg-fire-table");
    if (ft) {
      ft.innerHTML = `<table><thead><tr><th>ID</th><th>Category</th><th>Location</th><th>Sev</th><th>Delivery</th><th>Status</th><th>Unit</th><th>Actions</th></tr></thead><tbody>` +
        this.requests.map((r) => `<tr>
          <td><code>${r.id}</code></td>
          <td><strong>${r.category}</strong><br><small class="muted">${r.desc}</small></td>
          <td>${r.locText || "LOCATION UNKNOWN"}${r.row !== null && r.row !== "" ? `<br><small class="muted">r${r.row}, c${r.col}</small>` : ""}</td>
          <td><span class="pill ${r.severity === "CRITICAL" ? "pill-red" : "pill-amber"}">${r.severity}</span></td>
          <td><code>${r.delivery}</code></td>
          <td><strong>${r.status}</strong></td>
          <td>${r.assignedUnit}</td>
          <td style="white-space:nowrap;">
            <button class="btn" onclick="EmergencyModule.updateReq('${r.id}',{status:'Accepted',delivery:'ACKNOWLEDGED [SIM]'})">Accept</button>
            <button class="btn" onclick="EmergencyModule.updateReq('${r.id}',{status:'Team Assigned',assignedUnit:'UNIT_1'})">Assign U1</button>
            <button class="btn" onclick="EmergencyModule.updateReq('${r.id}',{status:'Resolved'})">Resolve</button>
          </td>
        </tr>`).join("") + `</tbody></table>`;
    }

    const hl = $("emg-hospital-list");
    if (hl) {
      const meds = this.requests.filter((r) => r.category === "MEDICAL EMERGENCY" || r.category === "TRAPPED PERSON");
      hl.innerHTML = meds.length === 0
        ? `<div class="muted">No medical requests logged.</div>`
        : meds.map((r) => `<div class="unit-row ${r.hospitalAck ? "active" : "cooldown"}">
            <div class="unit-head"><strong>${r.id} · ${r.people} affected</strong><span class="pill ${r.hospitalAck ? "pill-green" : "pill-amber"}">${r.hospitalAck ? "HOSPITAL ACK [SIM]" : "AWAITING ACK"}</span></div>
            <div class="muted" style="margin-bottom:8px;">${r.desc} (${r.locText || "LOCATION UNKNOWN"})</div>
            <div class="export-bar">
              <button class="btn" onclick="EmergencyModule.updateReq('${r.id}',{hospitalAck:true,status:'Accepted',delivery:'ACKNOWLEDGED [SIM]'})">Acknowledge [SIM]</button>
              <button class="btn" onclick="EmergencyModule.updateReq('${r.id}',{status:'En Route'})">Dispatch Ambulance</button>
              <button class="btn" onclick="EmergencyModule.updateReq('${r.id}',{status:'Resolved'})">Resolve</button>
            </div>
          </div>`).join("");
    }
    this.drawEmergencyMap();
  },

  bind() {
    this.load().then(() => this.render());
    window.addEventListener("online", () => this.updateConnectivityUI());
    window.addEventListener("offline", () => this.updateConnectivityUI());

    $("emg-sim-lan").addEventListener("change", (e) => {
      this.simLan = e.target.checked;
      this.updateConnectivityUI();
      toast(this.simLan ? "Simulated local network ON [DEMO]." : "Simulated local network OFF.");
    });
    $("emg-sim-relay-btn").addEventListener("click", () => this.relayQueued());
    document.querySelectorAll(".emg-cat-btn").forEach((b) => b.addEventListener("click", () => {
      $("emg-category").value = b.dataset.cat;
      $("emg-desc").focus();
      toast(`Category selected: ${b.dataset.cat}`);
    }));
    $("emg-demo-req-btn").addEventListener("click", () => {
      $("emg-category").value = "TRAPPED PERSON";
      $("emg-severity").value = "CRITICAL";
      $("emg-desc").value = "DEMO: Family stranded near east ridge trail, smoke visibility low.";
      $("emg-people").value = "3";
      $("emg-loc-text").value = "East Ridge Trail [DEMO]";
      $("emg-row").value = "29"; $("emg-col").value = "38";
    });
    $("emg-gps-btn").addEventListener("click", () => {
      if (!navigator.geolocation) return toast("Geolocation unavailable in this browser.");
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          $("emg-loc-text").value = `GPS ${pos.coords.latitude.toFixed(4)}, ${pos.coords.longitude.toFixed(4)}`;
          toast("Captured device GPS coordinates.");
        },
        (err) => toast("GPS denied/unavailable: " + err.message)
      );
    });
    $("emg-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      await this.createRequest({
        category: $("emg-category").value,
        severity: $("emg-severity").value,
        desc: $("emg-desc").value.trim(),
        people: Number($("emg-people").value) || 1,
        locText: $("emg-loc-text").value.trim() || "LOCATION UNKNOWN",
        row: $("emg-row").value !== "" ? Number($("emg-row").value) : null,
        col: $("emg-col").value !== "" ? Number($("emg-col").value) : null,
        demo: false,
      });
      $("emg-form").reset();
    });
    $("emg-chat-send").addEventListener("click", () => this.sendChat());
    $("emg-chat-input").addEventListener("keydown", (e) => { if (e.key === "Enter") this.sendChat(); });

    // SOS confirmation modal
    $("emg-sos-btn").addEventListener("click", () => $("sos-modal").classList.remove("hidden"));
    $("sos-cancel-btn").addEventListener("click", () => $("sos-modal").classList.add("hidden"));
    $("sos-confirm-btn").addEventListener("click", async () => {
      $("sos-modal").classList.add("hidden");
      await this.createRequest({
        category: "GENERAL EMERGENCY", severity: "CRITICAL",
        desc: "SOS BEACON ACTIVATED — immediate responder attention requested.",
        people: 1, locText: "LOCATION UNKNOWN", row: null, col: null, demo: false,
      });
    });
  },
};
