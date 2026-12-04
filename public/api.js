// Thin wrapper around the TransGoods REST API and its live event stream.
let token = null;
try { token = localStorage.getItem("tg.token"); } catch { /* storage unavailable */ }

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function setToken(next) {
  token = next;
  try {
    if (next) localStorage.setItem("tg.token", next);
    else localStorage.removeItem("tg.token");
  } catch { /* ignore */ }
}

export function hasToken() { return Boolean(token); }

export async function api(method, path, body) {
  let res;
  try {
    res = await fetch(path, {
      method,
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "network");
  }
  let data = {};
  try { data = await res.json(); } catch { /* empty body */ }
  if (!res.ok) {
    if (res.status === 401) setToken(null);
    throw new ApiError(res.status, data.error || res.statusText);
  }
  return data;
}

/** Open the live event stream. Reconnects automatically (EventSource does this itself). */
export function connectEvents(handlers) {
  if (!token || typeof EventSource === "undefined") return () => {};
  const es = new EventSource(`/api/events?token=${encodeURIComponent(token)}`);
  for (const [name, fn] of Object.entries(handlers)) {
    es.addEventListener(name, (e) => {
      try { fn(JSON.parse(e.data)); } catch { /* ignore malformed event */ }
    });
  }
  return () => es.close();
}

/** Place search with OpenStreetMap Nominatim, limited to Pakistan. */
export async function searchPlaces(query, near) {
  const params = new URLSearchParams({ q: query, format: "jsonv2", countrycodes: "pk", limit: "6", addressdetails: "0" });
  if (near) {
    const d = 0.5;
    params.set("viewbox", `${near.lng - d},${near.lat + d},${near.lng + d},${near.lat - d}`);
  }
  const res = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, { headers: { "Accept-Language": "en,ur" } });
  if (!res.ok) throw new Error("search failed");
  const rows = await res.json();
  return rows.map((r) => ({ lat: Number(r.lat), lng: Number(r.lon), address: r.display_name.split(",").slice(0, 3).join(",") }));
}
