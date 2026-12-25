// Small wrapper over Leaflet + OpenStreetMap. If Leaflet cannot load (no internet,
// blocked CDN), every method becomes a safe no-op and the app keeps working.
const FAISALABAD = [31.4187, 73.0791];

function leafletReady() {
  return new Promise((resolve) => {
    if (window.L) return resolve(true);
    let waited = 0;
    const timer = setInterval(() => {
      waited += 100;
      if (window.L || waited >= 4000) {
        clearInterval(timer);
        resolve(Boolean(window.L));
      }
    }, 100);
  });
}

function pin(color, label) {
  return window.L.divIcon({
    className: "pin",
    html: `<span class="pin-dot pin-${color}">${label}</span>`,
    iconSize: [30, 30],
    iconAnchor: [15, 15],
  });
}

export async function createMap(el, { onTap } = {}) {
  const ok = await leafletReady();
  if (!ok || !el) {
    if (el) el.classList.add("map-unavailable");
    return null;
  }
  const L = window.L;
  const map = L.map(el, { zoomControl: true, attributionControl: true }).setView(FAISALABAD, 13);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(map);
  if (onTap) map.on("click", (e) => onTap({ lat: e.latlng.lat, lng: e.latlng.lng }));

  const markers = new Map();
  const others = L.layerGroup().addTo(map);
  let route = null;

  return {
    set(key, point, color, label) {
      if (!point) {
        markers.get(key)?.remove();
        markers.delete(key);
        return;
      }
      const ll = [point.lat, point.lng];
      if (markers.has(key)) markers.get(key).setLatLng(ll);
      else markers.set(key, L.marker(ll, { icon: pin(color, label) }).addTo(map));
    },
    setOthers(points, color, label) {
      others.clearLayers();
      for (const p of points) L.marker([p.lat, p.lng], { icon: pin(color, label), opacity: 0.8 }).addTo(others);
    },
    /** The road route when `path` ([lat, lng] pairs) is given, otherwise a dashed straight line. */
    line(a, b, path) {
      route?.remove();
      if (!a || !b) return void (route = null);
      route = path?.length
        ? L.polyline(path, { color: "#1F4E9C", weight: 4 }).addTo(map)
        : L.polyline([[a.lat, a.lng], [b.lat, b.lng]], { color: "#1F4E9C", weight: 3, dashArray: "6 6" }).addTo(map);
    },
    fit(points) {
      const pts = points.filter(Boolean).map((p) => [p.lat, p.lng]);
      if (pts.length === 1) map.setView(pts[0], 15);
      else if (pts.length > 1) map.fitBounds(pts, { padding: [40, 40], maxZoom: 16 });
    },
    resize() { setTimeout(() => map.invalidateSize(), 50); },
    destroy() { map.remove(); },
  };
}

export function directionsUrl(to, from) {
  const params = new URLSearchParams({ api: "1", destination: `${to.lat},${to.lng}`, travelmode: "driving" });
  if (from) params.set("origin", `${from.lat},${from.lng}`);
  return `https://www.google.com/maps/dir/?${params}`;
}
