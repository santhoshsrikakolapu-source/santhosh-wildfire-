/* GEO-INTELLIGENCE MAP (Leaflet) — Nilgiri Biosphere Reserve [DEMO / SIMULATED]
 * Base layers: CartoDB Dark, Esri World Imagery (Satellite), OpenStreetMap (Street), OpenTopoMap (Terrain).
 * All incidents, sightings, sensor telemetry, and facilities are explicitly labelled DEMO / SIMULATED.
 * Integrates with EmergencyModule (IndexedDB) for map-based emergency request pinning.
 */
"use strict";

(function () {
  const CENTER = [11.4100, 76.7000]; // Nilgiri Biosphere / Ooty region
  const DEFAULT_ZOOM = 11;

  // All demonstration records explicitly tagged DEMO / SIMULATED
  const DEMO_FIRES = [
    { id: "INC-N01 [DEMO]", lat: 11.448, lng: 76.642, severity: "CRITICAL", areaHa: 142, time: "12:18 IST [SIM]", windDir: 48, windKmh: 16.4, settlements: "Masinagudi belt (4.1 km)", resources: "Engine Alpha, Helitack One", wildlifeNear: "Elephant herd (1.4 km)" },
    { id: "INC-N02 [DEMO]", lat: 11.392, lng: 76.758, severity: "HIGH", areaHa: 68, time: "12:34 IST [SIM]", windDir: 54, windKmh: 13.8, settlements: "Coonoor Ridge (3.6 km)", resources: "Hotshot Crew 1", wildlifeNear: "Sambar Deer (2.1 km)" },
  ];

  const DEMO_HISTORY = [
    { id: "HIST-2024-A [DEMO]", lat: 11.505, lng: 76.592, year: "2024", areaHa: 95 },
    { id: "HIST-2023-B [DEMO]", lat: 11.345, lng: 76.790, year: "2023", areaHa: 61 },
  ];

  const DEMO_ANIMALS = [
    { id: "WL-GEO-01", species: "Elephant", icon: "🐘", status: "urgent", endangered: true, conf: 91, method: "Image [DEMO]", lat: 11.454, lng: 76.655, time: "12:22 IST [SIM]", trail: [[11.468, 76.640], [11.461, 76.648], [11.454, 76.655]] },
    { id: "WL-GEO-02", species: "Tiger", icon: "🐅", status: "risk", endangered: true, conf: 84, method: "Audio [DEMO]", lat: 11.472, lng: 76.688, time: "12:10 IST [SIM]", trail: [[11.482, 76.678], [11.472, 76.688]] },
    { id: "WL-GEO-03", species: "Deer", icon: "🦌", status: "safe", endangered: false, conf: 88, method: "Image [DEMO]", lat: 11.365, lng: 76.682, time: "11:55 IST [SIM]", trail: [] },
    { id: "WL-GEO-04", species: "Nilgiri Tahr", icon: "🐐", status: "risk", endangered: true, conf: 79, method: "Image [DEMO]", lat: 11.404, lng: 76.742, time: "12:29 IST [SIM]", trail: [[11.412, 76.734], [11.404, 76.742]] },
    { id: "WL-GEO-05", species: "Unknown Call", icon: "?", status: "unknown", endangered: false, conf: 42, method: "Audio [DEMO]", lat: 11.430, lng: 76.718, time: "12:31 IST [SIM]", trail: [] },
    { id: "WL-GEO-06", species: "Elephant", icon: "🐘", status: "safe", endangered: true, conf: 93, method: "Image [DEMO]", lat: 11.515, lng: 76.625, time: "11:48 IST [SIM]", trail: [] },
  ];

  const DEMO_SENSORS = [
    { id: "NODE-N01", category: "Thermal + Smoke", status: "ONLINE", lat: 11.444, lng: 76.652, temp: 38.4, rh: 18, wind: 16.4, smoke: "HIGH", comm: "10s ago [SIM]" },
    { id: "NODE-N02", category: "Weather Tower", status: "ONLINE", lat: 11.415, lng: 76.695, temp: 31.2, rh: 26, wind: 14.2, smoke: "LOW", comm: "18s ago [SIM]" },
    { id: "NODE-N03", category: "Acoustic Bio-Node", status: "ONLINE", lat: 11.468, lng: 76.680, temp: 29.8, rh: 30, wind: 11.5, smoke: "MOD", comm: "24s ago [SIM]" },
    { id: "NODE-N04", category: "Thermal + Smoke", status: "DEGRADED", lat: 11.396, lng: 76.752, temp: 35.1, rh: 21, wind: 13.8, smoke: "HIGH", comm: "4m ago [SIM]" },
    { id: "NODE-N05", category: "LoRa Relay Node", status: "OFFLINE", lat: 11.490, lng: 76.615, temp: null, rh: null, wind: null, smoke: "N/A", comm: "28m ago [SIM]" },
    { id: "NODE-N06", category: "Weather Tower", status: "ONLINE", lat: 11.352, lng: 76.720, temp: 27.6, rh: 36, wind: 9.4, smoke: "LOW", comm: "12s ago [SIM]" },
  ];

  const DEMO_FACILITIES = [
    { id: "FAC-FIRE-1", type: "Fire Station", icon: "🚒", name: "Ooty Fire Station [REF]", lat: 11.4102, lng: 76.6950 },
    { id: "FAC-HOSP-1", type: "Hospital", icon: "🏥", name: "District Hospital Ooty [REF]", lat: 11.4128, lng: 76.7062 },
    { id: "FAC-VET-1", type: "Veterinary Hospital", icon: "🩺", name: "Wildlife Vet Unit [DEMO]", lat: 11.4745, lng: 76.6310 },
    { id: "FAC-RESC-1", type: "Wildlife Rescue Centre", icon: "🐾", name: "Mudumalai Rescue Hub [DEMO]", lat: 11.5310, lng: 76.5900 },
    { id: "FAC-FOREST-1", type: "Forest Dept Office", icon: "🌲", name: "Nilgiri Forest HQ [REF]", lat: 11.4060, lng: 76.7120 },
    { id: "FAC-SHEL-1", type: "Emergency Shelter", icon: "⛺", name: "Coonoor Relief Shelter [DEMO]", lat: 11.3530, lng: 76.7959 },
    { id: "FAC-WATER-1", type: "Water Resource", icon: "💧", name: "Pykara Lake Intake [REF]", lat: 11.4590, lng: 76.6005 },
  ];

  const FOREST_POLYGONS = [
    [[11.55, 76.52], [11.58, 76.67], [11.49, 76.76], [11.42, 76.72], [11.42, 76.56], [11.49, 76.51]],
    [[11.41, 76.63], [11.43, 76.79], [11.33, 76.83], [11.31, 76.68], [11.35, 76.61]],
  ];

  function haversineKm(a, b) {
    const R = 6371, dLat = ((b[0] - a[0]) * Math.PI) / 180, dLng = ((b[1] - a[1]) * Math.PI) / 180;
    const s = Math.sin(dLat / 2) ** 2 + Math.cos((a[0] * Math.PI) / 180) * Math.cos((b[0] * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
  }

  function makeIcon(html, cls, size = 24) {
    return L.divIcon({
      className: "",
      html: `<div class="geo-pulse-marker ${cls}" style="width:${size}px;height:${size}px;">${html}</div>`,
      iconSize: [size, size],
      iconAnchor: [size / 2, size / 2],
    });
  }

  window.GeoMapModule = {
    map: null,
    baseLayers: {},
    layers: {},
    pinMode: false,
    routeLayer: null,

    init() {
      if (this.map) {
        setTimeout(() => this.map.invalidateSize(), 120);
        return;
      }
      const el = $("geo-leaflet-map");
      if (!el) return;
      if (typeof L === "undefined") {
        el.innerHTML = `<div style="padding:32px;text-align:center;color:#FFB547;font-family:ui-monospace,monospace;">Leaflet tile library unavailable (offline mode). Use the 100% offline Command Centre canvas map &amp; Live Simulation instead.</div>`;
        return;
      }

      this.map = L.map("geo-leaflet-map", { center: CENTER, zoom: DEFAULT_ZOOM, zoomControl: true });

      this.baseLayers = {
        dark: L.tileLayer("https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png", { attribution: "© OpenStreetMap © CARTO", maxZoom: 19 }),
        satellite: L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", { attribution: "Tiles © Esri", maxZoom: 18 }),
        street: L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { attribution: "© OpenStreetMap", maxZoom: 19 }),
        terrain: L.tileLayer("https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png", { attribution: "© OpenTopoMap", maxZoom: 17 }),
      };
      this.baseLayers.dark.addTo(this.map);

      const keys = ["fires", "threats", "history", "wind", "forest", "animals", "endangered", "unknown", "sensors", "facilities", "routes"];
      keys.forEach((k) => { this.layers[k] = L.layerGroup(); });
      this.routeLayer = L.layerGroup().addTo(this.map);

      this.populateLayers();
      this.syncLayerVisibility();
      this.renderMiniStats();

      this.map.on("mousemove", (e) => {
        const cr = $("geo-coords-readout");
        if (cr) cr.textContent = `${e.latlng.lat.toFixed(4)}°N, ${e.latlng.lng.toFixed(4)}°E`;
      });

      this.map.on("click", (e) => {
        if (!this.pinMode) return;
        this.pinMode = false;
        $("geo-pin-emg-btn").textContent = "+ Pin Emergency on Map";
        $("geo-pin-hint").textContent = "Pinned coordinates sent to Emergency form (IndexedDB).";
        if (window.EmergencyModule) {
          $("emg-loc-text").value = `Map Pin ${e.latlng.lat.toFixed(4)}°N, ${e.latlng.lng.toFixed(4)}°E`;
          $("emg-desc").value = "Citizen emergency pinned from Geo-Intelligence Map.";
          switchPage("emergency");
          toast("Coordinates loaded into Emergency Report form.", "fire");
        }
      });

      this.bindUI();
    },

    populateLayers() {
      // Forest boundaries
      FOREST_POLYGONS.forEach((poly, i) => {
        L.polygon(poly, { color: "#10B981", weight: 1.8, dashArray: "6 5", fillColor: "#10B981", fillOpacity: 0.08 })
          .bindTooltip(`Protected Forest Reserve ${i + 1} [REF]`, { sticky: true })
          .addTo(this.layers.forest);
      });

      // Active fires + threat zones + wind vectors
      DEMO_FIRES.forEach((f) => {
        L.circle([f.lat, f.lng], { radius: 2200, color: "#FF6B25", weight: 1.5, fillColor: "#FF6B25", fillOpacity: 0.16, dashArray: "4 4" })
          .bindTooltip(`${f.id} Potential Threat Zone`, { sticky: true })
          .addTo(this.layers.threats);

        L.circle([f.lat, f.lng], { radius: 950, color: "#FF3030", weight: 2, fillColor: "#FF3030", fillOpacity: 0.28 })
          .addTo(this.layers.fires);

        const mk = L.marker([f.lat, f.lng], { icon: makeIcon("🔥", "fire", 26) })
          .bindTooltip(`${f.id} (${f.severity})`)
          .on("click", () => this.inspectFire(f));
        mk.addTo(this.layers.fires);

        // Spread / Wind vector arrow
        const rad = (f.windDir * Math.PI) / 180;
        const end = [f.lat + Math.cos(rad) * 0.032, f.lng + Math.sin(rad) * 0.032];
        L.polyline([[f.lat, f.lng], end], { color: "#35D5FF", weight: 2.5, dashArray: "5 4" })
          .bindTooltip(`Wind: ${f.windKmh} km/h · Spread direction [SIM]`)
          .addTo(this.layers.wind);
      });

      // Historical fires
      DEMO_HISTORY.forEach((h) => {
        L.circle([h.lat, h.lng], { radius: 1300, color: "#64748b", weight: 1.4, fillColor: "#64748b", fillOpacity: 0.18 })
          .bindPopup(`<strong>${h.id}</strong><br>Year: ${h.year}<br>Area: ${h.areaHa} ha [DEMO]`)
          .addTo(this.layers.history);
      });

      // Wildlife sightings (safe=green, risk=amber, urgent=red, unknown=purple)
      DEMO_ANIMALS.forEach((a) => {
        const mk = L.marker([a.lat, a.lng], { icon: makeIcon(a.icon, `animal ${a.status}`, 26) })
          .bindTooltip(`${a.species} (${a.status.toUpperCase()}) [DEMO]`)
          .on("click", () => this.inspectAnimal(a));
        if (a.status === "unknown") {
          mk.addTo(this.layers.unknown);
        } else {
          mk.addTo(this.layers.animals);
          if (a.endangered) {
            const mkE = L.marker([a.lat, a.lng], { icon: makeIcon(a.icon, `animal ${a.status}`, 26) })
              .bindTooltip(`${a.species} — ENDANGERED [DEMO]`)
              .on("click", () => this.inspectAnimal(a));
            mkE.addTo(this.layers.endangered);
          }
        }
        if (a.trail && a.trail.length > 1) {
          L.polyline(a.trail, { color: a.status === "urgent" ? "#FF3030" : "#10B981", weight: 2, dashArray: "3 5" })
            .addTo(this.layers.animals);
        }
      });

      // Sensor network nodes
      DEMO_SENSORS.forEach((s) => {
        const cls = s.status === "ONLINE" ? "sensor-on" : s.status === "DEGRADED" ? "sensor-warn" : "sensor-off";
        L.marker([s.lat, s.lng], { icon: makeIcon("◉", cls, 22) })
          .bindTooltip(`${s.id} · ${s.status} [SIM]`)
          .on("click", () => this.inspectSensor(s))
          .addTo(this.layers.sensors);
      });

      // Emergency facilities
      DEMO_FACILITIES.forEach((fac) => {
        L.marker([fac.lat, fac.lng], { icon: makeIcon(fac.icon, "fac", 25) })
          .bindTooltip(`${fac.name} (${fac.type})`)
          .on("click", () => this.inspectFacility(fac))
          .addTo(this.layers.facilities);
      });

      // Default response routes (straight-line geodesic estimate)
      DEMO_FIRES.forEach((f) => {
        const nearest = this.findNearestFacility([f.lat, f.lng]);
        if (nearest) {
          L.polyline([[f.lat, f.lng], [nearest.fac.lat, nearest.fac.lng]], { color: "#10B981", weight: 2, dashArray: "6 6", opacity: 0.78 })
            .bindTooltip(`Direct line: ${nearest.km.toFixed(1)} km to ${nearest.fac.name} (~${nearest.etaMin} min est.)`)
            .addTo(this.layers.routes);
        }
      });
    },

    findNearestFacility(latlng) {
      let best = null;
      DEMO_FACILITIES.forEach((fac) => {
        const km = haversineKm(latlng, [fac.lat, fac.lng]);
        if (!best || km < best.km) best = { fac, km, etaMin: Math.max(4, Math.round((km / 32) * 60)) };
      });
      return best;
    },

    drawRouteToNearest(latlng, label) {
      this.routeLayer.clearLayers();
      const nearest = this.findNearestFacility(latlng);
      if (!nearest) return null;
      L.polyline([latlng, [nearest.fac.lat, nearest.fac.lng]], { color: "#35D5FF", weight: 3.2 })
        .bindTooltip(`Active route: ${label} → ${nearest.fac.name} (${nearest.km.toFixed(1)} km, ~${nearest.etaMin}m est.)`)
        .addTo(this.routeLayer);
      return nearest;
    },

    inspectFire(f) {
      const rt = this.drawRouteToNearest([f.lat, f.lng], f.id);
      $("geo-inspector-body").innerHTML = `
        <div class="pill pill-red" style="margin-bottom:8px;">ACTIVE FIRE [DEMO]</div>
        <h4 style="margin:0 0 8px;">${f.id}</h4>
        <div class="geo-kv"><span>Coordinates</span><strong>${f.lat.toFixed(4)}, ${f.lng.toFixed(4)}</strong></div>
        <div class="geo-kv"><span>Detected</span><strong>${f.time}</strong></div>
        <div class="geo-kv"><span>Severity</span><strong>${f.severity}</strong></div>
        <div class="geo-kv"><span>Est. Area</span><strong>${f.areaHa} ha</strong></div>
        <div class="geo-kv"><span>Wind</span><strong>${f.windKmh} km/h (${f.windDir}°)</strong></div>
        <div class="geo-kv"><span>Nearby Wildlife</span><strong>${f.wildlifeNear}</strong></div>
        <div class="geo-kv"><span>Settlement</span><strong>${f.settlements}</strong></div>
        <div class="geo-kv"><span>Resources</span><strong>${f.resources}</strong></div>
        ${rt ? `<div class="geo-kv"><span>Nearest Base</span><strong>${rt.fac.name}</strong></div>
        <div class="geo-kv"><span>Direct Dist / ETA</span><strong>${rt.km.toFixed(1)} km / ~${rt.etaMin}m</strong></div>` : ""}`;
    },

    inspectAnimal(a) {
      const rt = this.drawRouteToNearest([a.lat, a.lng], a.species);
      $("geo-inspector-body").innerHTML = `
        <div class="pill ${a.status === "urgent" ? "pill-red" : a.status === "risk" ? "pill-amber" : a.status === "unknown" ? "" : "pill-green"}" style="margin-bottom:8px;">${a.status.toUpperCase()} [DEMO]</div>
        <h4 style="margin:0 0 8px;">${a.icon} ${a.species} ${a.endangered ? '<span class="pill pill-amber">ENDANGERED</span>' : ""}</h4>
        <div class="geo-kv"><span>ID</span><strong>${a.id}</strong></div>
        <div class="geo-kv"><span>Method</span><strong>${a.method}</strong></div>
        <div class="geo-kv"><span>Confidence</span><strong>${a.conf}%</strong></div>
        <div class="geo-kv"><span>Last Seen</span><strong>${a.time}</strong></div>
        <div class="geo-kv"><span>Coordinates</span><strong>${a.lat.toFixed(4)}, ${a.lng.toFixed(4)}</strong></div>
        ${rt ? `<div class="geo-kv"><span>Nearest Help</span><strong>${rt.fac.name} (${rt.km.toFixed(1)} km)</strong></div>` : ""}`;
    },

    inspectSensor(s) {
      $("geo-inspector-body").innerHTML = `
        <div class="pill ${s.status === "ONLINE" ? "pill-cyan" : s.status === "DEGRADED" ? "pill-amber" : "pill-red"}" style="margin-bottom:8px;">SENSOR ${s.status} [SIM]</div>
        <h4 style="margin:0 0 8px;">${s.id}</h4>
        <div class="geo-kv"><span>Category</span><strong>${s.category}</strong></div>
        <div class="geo-kv"><span>Coordinates</span><strong>${s.lat.toFixed(4)}, ${s.lng.toFixed(4)}</strong></div>
        <div class="geo-kv"><span>Last Comm</span><strong>${s.comm}</strong></div>
        <div class="geo-kv"><span>Temp / RH</span><strong>${s.temp !== null ? `${s.temp}°C / ${s.rh}%` : "N/A"}</strong></div>
        <div class="geo-kv"><span>Wind</span><strong>${s.wind !== null ? `${s.wind} km/h` : "N/A"}</strong></div>
        <div class="geo-kv"><span>Smoke Index</span><strong>${s.smoke}</strong></div>`;
    },

    inspectFacility(fac) {
      $("geo-inspector-body").innerHTML = `
        <div class="pill pill-cyan" style="margin-bottom:8px;">${fac.type.toUpperCase()}</div>
        <h4 style="margin:0 0 8px;">${fac.icon} ${fac.name}</h4>
        <div class="geo-kv"><span>ID</span><strong>${fac.id}</strong></div>
        <div class="geo-kv"><span>Coordinates</span><strong>${fac.lat.toFixed(4)}, ${fac.lng.toFixed(4)}</strong></div>
        <p class="muted" style="margin-top:8px;">Reference location marker for Nilgiri region response planning. Routing uses direct geodesic distance estimates unless an external routing server is connected.</p>`;
    },

    syncLayerVisibility() {
      const mapping = [
        ["gl-fires", "fires"], ["gl-threats", "threats"], ["gl-history", "history"],
        ["gl-wind", "wind"], ["gl-forest", "forest"], ["gl-animals", "animals"],
        ["gl-endangered", "endangered"], ["gl-unknown", "unknown"],
        ["gl-sensors", "sensors"], ["gl-facilities", "facilities"], ["gl-routes", "routes"],
      ];
      mapping.forEach(([chkId, key]) => {
        const chk = $(chkId);
        if (!chk || !this.layers[key]) return;
        if (chk.checked) this.layers[key].addTo(this.map);
        else this.map.removeLayer(this.layers[key]);
      });
    },

    renderMiniStats() {
      const el = $("geo-mini-stats");
      if (!el) return;
      const onSensors = DEMO_SENSORS.filter((s) => s.status === "ONLINE").length;
      el.innerHTML = `
        <div class="geo-stat"><span>ACTIVE FIRES</span><strong>${DEMO_FIRES.length}</strong></div>
        <div class="geo-stat"><span>WILDLIFE</span><strong>${DEMO_ANIMALS.length}</strong></div>
        <div class="geo-stat"><span>SENSORS UP</span><strong>${onSensors}/${DEMO_SENSORS.length}</strong></div>
        <div class="geo-stat"><span>FACILITIES</span><strong>${DEMO_FACILITIES.length}</strong></div>`;
    },

    async searchLocation() {
      const q = $("geo-search-input").value.trim();
      if (!q) return;
      const coordMatch = q.match(/^(-?\d+\.?\d*)\s*,\s*(-?\d+\.?\d*)$/);
      if (coordMatch) {
        const lat = Number(coordMatch[1]), lng = Number(coordMatch[2]);
        this.map.setView([lat, lng], 13);
        toast(`Navigated to ${lat.toFixed(4)}, ${lng.toFixed(4)}`);
        return;
      }
      try {
        const res = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(q)}`);
        const data = await res.json();
        if (data && data[0]) {
          this.map.setView([Number(data[0].lat), Number(data[0].lon)], 12);
          toast(`Found: ${data[0].display_name.split(",")[0]}`);
        } else toast("Location not found.");
      } catch (_) {
        toast("Search requires internet connectivity (enter lat, lon directly when offline).");
      }
    },

    bindUI() {
      document.querySelectorAll("#geo-base-pills .layer-pill").forEach((btn) => {
        btn.addEventListener("click", () => {
          document.querySelectorAll("#geo-base-pills .layer-pill").forEach((b) => b.classList.remove("active"));
          btn.classList.add("active");
          Object.values(this.baseLayers).forEach((l) => this.map.removeLayer(l));
          this.baseLayers[btn.dataset.base].addTo(this.map);
        });
      });

      ["gl-fires", "gl-threats", "gl-history", "gl-wind", "gl-forest", "gl-animals", "gl-endangered", "gl-unknown", "gl-sensors", "gl-facilities", "gl-routes"].forEach((id) => {
        const el = $(id);
        if (el) el.addEventListener("change", () => this.syncLayerVisibility());
      });

      $("geo-search-btn").addEventListener("click", () => this.searchLocation());
      $("geo-search-input").addEventListener("keydown", (e) => { if (e.key === "Enter") this.searchLocation(); });
      $("geo-reset-btn").addEventListener("click", () => { this.routeLayer.clearLayers(); this.map.setView(CENTER, DEFAULT_ZOOM); });
      $("geo-fullscreen-btn").addEventListener("click", () => {
        $("geo-map-shell").classList.toggle("is-fullscreen");
        setTimeout(() => this.map.invalidateSize(), 150);
      });
      $("geo-gps-btn").addEventListener("click", () => {
        if (!navigator.geolocation) return toast("Geolocation unavailable.");
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            const ll = [pos.coords.latitude, pos.coords.longitude];
            this.map.setView(ll, 13);
            L.circleMarker(ll, { radius: 8, color: "#35D5FF", fillColor: "#35D5FF", fillOpacity: 0.7 }).bindPopup("Your Location").addTo(this.routeLayer);
            toast("Centered on your GPS location.");
          },
          (err) => toast("Location permission denied: " + err.message)
        );
      });
      $("geo-pin-emg-btn").addEventListener("click", () => {
        this.pinMode = !this.pinMode;
        $("geo-pin-emg-btn").textContent = this.pinMode ? "Click Map to Pin (Cancel)" : "+ Pin Emergency on Map";
        $("geo-pin-hint").textContent = this.pinMode ? "Click anywhere on the map to pin an emergency location." : "Click any marker for telemetry or pin a citizen request into IndexedDB.";
      });
    },
  };
})();
