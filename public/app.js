import { api, ApiError, connectEvents, searchPlaces } from "./api.js";
import { dateTime, getLang, money, setLang, t } from "./i18n.js";
import { createMap, directionsUrl } from "./map.js";

const $ = (sel, root = document) => root.querySelector(sel);
const app = $("#app");

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const STEPS = ["requested", "accepted", "arrived", "loading", "in_transit", "delivered"];
const NEXT = { accepted: "arrived", arrived: "loading", loading: "in_transit", in_transit: "delivered" };
const CANCELLABLE = { customer: ["requested", "accepted", "arrived"], driver: ["accepted", "arrived"] };

const state = {
  config: null,
  user: null,
  tab: "main",
  booking: null,
  history: [],
  requests: [],
  form: { pickup: null, dropoff: null, field: "pickup", helpers: 0, when: "now", scheduledAt: "", notes: "", vehicle: null },
  quotes: [],
  nearby: [],
  map: null,
  geoWatch: null,
  geoOk: false,
  lastSent: 0,
  myLocation: null,
  closeEvents: () => {},
  alertsOn: false,
  timers: [],
};

// ---------------- utilities ----------------

let toastTimer;
function toast(message) {
  const el = $("#toast");
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), 4000);
}

function errorText(err) {
  if (err instanceof ApiError && err.status === 0) return t("offlineMsg");
  return err?.message && err.message !== "network" ? err.message : t("errorGeneric");
}

async function guarded(fn) {
  try {
    await fn();
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) return showAuth();
    toast(errorText(err));
  }
}

function vehicleName(type) {
  return t(`vehicle_${type}`);
}

function stopBackground() {
  state.closeEvents();
  state.closeEvents = () => {};
  for (const id of state.timers) clearInterval(id);
  state.timers = [];
  if (state.geoWatch !== null && navigator.geolocation) navigator.geolocation.clearWatch(state.geoWatch);
  state.geoWatch = null;
  state.map?.destroy();
  state.map = null;
}

function updateTopbar() {
  $("#lang-toggle").textContent = getLang() === "ur" ? "English" : "اردو";
  const out = $("#logout");
  out.hidden = !state.user;
  out.textContent = t("signOut");
}

// ---------------- auth ----------------

function showAuth(mode = "login") {
  stopBackground();
  state.user = null;
  updateTopbar();
  const vehicles = state.config?.vehicles ?? [];
  app.innerHTML = `
    <section class="card auth">
      <h1>${t(mode === "login" ? "signIn" : mode === "reset" ? "resetTitle" : "createAccount")}</h1>
      <p class="muted">${t("tagline")}</p>
      <form id="auth-form" novalidate>
        ${mode === "register" ? `
          <fieldset class="segmented" role="radiogroup" aria-label="${t("iAm")}">
            <legend>${t("iAm")}</legend>
            <label><input type="radio" name="role" value="customer" checked> ${t("roleCustomer")}</label>
            <label><input type="radio" name="role" value="driver"> ${t("roleDriver")}</label>
          </fieldset>
          <label>${t("name")}<input name="name" autocomplete="name" required minlength="2" maxlength="60"></label>` : ""}
        <label>${t("phone")}<input name="phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="0300 1234567" required></label>
        ${mode !== "login" ? `
          <div class="otp-row">
            <label>${t("smsCode")}<input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" placeholder="123456"></label>
            <button class="btn-secondary" id="send-code" type="button">${t("sendCode")}</button>
          </div>` : ""}
        <label>${t(mode === "reset" ? "newPassword" : "password")}<input name="password" type="password" autocomplete="${mode === "login" ? "current-password" : "new-password"}" required minlength="8"></label>
        ${mode === "register" ? `
          <div id="driver-fields" hidden>
            <label>${t("vehicleType")}
              <select name="vehicleType">${vehicles.map((v) => `<option value="${v.type}">${esc(vehicleName(v.type))}</option>`).join("")}</select>
            </label>
            <label>${t("plate")}<input name="plate" placeholder="FDA-1234" autocapitalize="characters" maxlength="15"></label>
            <label>${t("cnic")}<input name="cnic" inputmode="numeric" placeholder="33100-1234567-1" maxlength="15"></label>
            <label>${t("licenceNo")}<input name="licenceNo" autocapitalize="characters" maxlength="25"></label>
            <p class="muted small">${t("papersNote")}</p>
          </div>` : ""}
        <button class="btn-primary" type="submit">${t(mode === "login" ? "signIn" : mode === "reset" ? "resetPassword" : "createAccount")}</button>
      </form>
      ${mode === "login" ? `<p class="switch"><button class="btn-link" id="forgot" type="button">${t("forgot")}</button></p>` : ""}
      <p class="switch">${t(mode === "login" ? "noAccount" : "haveAccount")}
        <button class="btn-link" id="auth-switch" type="button">${t(mode === "login" ? "createAccount" : "signIn")}</button></p>
    </section>`;
  $("#auth-switch").onclick = () => showAuth(mode === "login" ? "register" : "login");
  if ($("#forgot")) $("#forgot").onclick = () => showAuth("reset");
  const form = $("#auth-form");
  const sendBtn = $("#send-code");
  if (sendBtn) {
    sendBtn.onclick = () => guarded(async () => {
      sendBtn.disabled = true;
      try {
        await api("POST", "/api/auth/otp", { phone: form.phone.value, purpose: mode === "reset" ? "reset" : "register" });
      } catch (err) {
        sendBtn.disabled = false;
        throw err;
      }
      toast(t("codeSent"));
      form.code.focus();
      let left = 60;
      const timer = setInterval(() => {
        left -= 1;
        sendBtn.textContent = left > 0 ? `${t("sendAgain")} (${left})` : t("sendAgain");
        if (left <= 0) {
          clearInterval(timer);
          sendBtn.disabled = false;
        }
      }, 1000);
    });
  }
  form.addEventListener("change", () => {
    const df = $("#driver-fields");
    if (df) df.hidden = form.role.value !== "driver";
  });
  form.onsubmit = (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    guarded(async () => {
      const path = { login: "/api/auth/login", register: "/api/auth/register", reset: "/api/auth/reset" }[mode];
      const res = await api("POST", path, data);
      state.user = res.user;
      start();
    });
  };
}

// ---------------- shell shared by both roles ----------------

async function renderShell() {
  stopBackground();
  updateTopbar();
  if (state.user.role === "operator") return renderOffice();
  const isDriver = state.user.role === "driver";
  app.innerHTML = `
    <nav class="tabs" role="tablist">
      <button role="tab" data-tab="main" aria-selected="${state.tab === "main"}">${t(isDriver ? "requests_tab" : "book_tab")}</button>
      <button role="tab" data-tab="history" aria-selected="${state.tab === "history"}">${t("history")}</button>
    </nav>
    <div class="layout">
      <div id="map" class="map" aria-label="Map"></div>
      <section id="panel" class="panel"></section>
    </div>`;
  for (const b of app.querySelectorAll("[data-tab]")) {
    b.onclick = () => {
      state.tab = b.dataset.tab;
      for (const x of app.querySelectorAll("[data-tab]")) x.setAttribute("aria-selected", String(x === b));
      renderPanel();
    };
  }
  state.map = await createMap($("#map"), { onTap: isDriver ? setDriverLocationManually : onMapTap });
  if (!state.map) $("#map").textContent = t("mapUnavailable");
  state.closeEvents = connectEvents({
    booking: (b) => {
      if (state.booking && state.booking.id !== b.id && b.status === "cancelled") return;
      state.booking = ["delivered", "cancelled"].includes(b.status) && state.user.role === "driver" ? null : b;
      if (b.status === "delivered" && state.user.role === "customer") state.booking = b;
      renderPanel();
      if (state.user.role === "driver") refreshMe();
    },
    driver_location: (loc) => {
      if (state.booking?.counterpart && state.booking.id === loc.bookingId) {
        state.booking.counterpart.location = loc;
        state.map?.set("driver", loc, "blue", "🚚");
      }
    },
    requests_changed: () => isDriver && loadRequests(),
    account: async (a) => {
      await refreshMe();
      if (a.status === "verified") toast(t("verifiedNow"));
      if (a.status !== "verified") stopSharingLocation();
      renderPanel();
    },
  });
  await checkAlerts();
  if (isDriver) startDriver();
  else startCustomer();
}

async function refreshMe() {
  try {
    state.user = (await api("GET", "/api/me")).user;
    if (state.tab === "main" && !state.booking) renderPanel();
  } catch { /* keep old data */ }
}

function renderPanel() {
  if (state.tab === "history") return renderHistory();
  if (state.user.role === "driver") return renderDriverMain();
  return renderCustomerMain();
}

// ---------------- customer ----------------

async function startCustomer() {
  await guarded(async () => {
    state.booking = (await api("GET", "/api/bookings/active")).booking;
  });
  renderPanel();
  if (navigator.geolocation && !state.form.pickup) {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        state.myLocation = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        if (!state.booking) state.map?.fit([state.myLocation]);
        loadNearby();
      },
      () => loadNearby(),
      { timeout: 8000, maximumAge: 60_000 },
    );
  } else loadNearby();
  state.timers.push(setInterval(loadNearby, 30_000));
}

async function loadNearby() {
  if (state.booking) return state.map?.setOthers([], "green", "");
  const at = state.form.pickup ?? state.myLocation ?? { lat: 31.4187, lng: 73.0791 };
  try {
    const q = new URLSearchParams({ lat: at.lat, lng: at.lng });
    if (state.form.vehicle) q.set("vehicle", state.form.vehicle);
    state.nearby = (await api("GET", `/api/drivers/nearby?${q}`)).drivers;
    state.map?.setOthers(state.nearby, "green", "🚚");
    const el = $("#nearby");
    if (el) el.textContent = state.nearby.length ? t("nearbyDrivers", { n: state.nearby.length }) : t("noNearby");
  } catch { /* nearby is a nice-to-have */ }
}

function onMapTap(point) {
  if (state.booking || state.tab !== "main") return;
  setPlace(state.form.field, { ...point, address: `${point.lat.toFixed(5)}, ${point.lng.toFixed(5)}` });
}

function setPlace(field, place) {
  state.form[field] = place;
  state.form.field = field === "pickup" && !state.form.dropoff ? "dropoff" : field;
  state.map?.set(field, place, field === "pickup" ? "green" : "red", field === "pickup" ? "A" : "B");
  state.map?.line(state.form.pickup, state.form.dropoff);
  state.map?.fit([state.form.pickup, state.form.dropoff]);
  renderPanel();
  loadQuotes();
  if (field === "pickup") loadNearby();
}

async function loadQuotes() {
  const { pickup, dropoff, helpers, when, scheduledAt } = state.form;
  if (!pickup || !dropoff) return;
  await guarded(async () => {
    const body = { pickup, dropoff, helpers, scheduledAt: when === "later" && scheduledAt ? new Date(scheduledAt).toISOString() : null };
    const res = await api("POST", "/api/quote", body);
    state.quotes = res.quotes;
    // draw the road route when the server measured one; otherwise keep the dashed straight line
    if (res.route?.geometry?.length) state.map?.line(pickup, dropoff, res.route.geometry);
    renderPanel();
  });
}

function placeInput(field) {
  const p = state.form[field];
  return `
    <div class="place ${state.form.field === field ? "place-active" : ""}" data-field="${field}">
      <span class="pin-dot pin-${field === "pickup" ? "green" : "red"}">${field === "pickup" ? "A" : "B"}</span>
      <div class="place-body">
        <label for="q-${field}">${t(field)}</label>
        <input id="q-${field}" class="place-search" data-field="${field}" type="search" autocomplete="off"
          placeholder="${esc(t("searchPlace"))}" value="${esc(p?.address ?? "")}">
        <ul class="results" id="results-${field}" hidden></ul>
      </div>
      ${field === "pickup" ? `<button class="btn-ghost small" id="use-location" type="button">📍 ${t("useMyLocation")}</button>` : ""}
    </div>`;
}

function renderCustomerMain() {
  const panel = $("#panel");
  if (!panel) return;
  if (state.booking) return renderCustomerBooking(panel);
  const f = state.form;
  const quote = state.quotes.find((q) => q.vehicle === f.vehicle);
  panel.innerHTML = `
    <form id="book-form" class="stack" novalidate>
      ${placeInput("pickup")}
      ${placeInput("dropoff")}
      <p id="nearby" class="muted small"></p>
      <div class="row">
        <label class="grow">${t("helpers")}
          <div class="stepper">
            <button type="button" id="h-minus" aria-label="-">−</button>
            <output id="helpers">${f.helpers}</output>
            <button type="button" id="h-plus" aria-label="+">+</button>
          </div>
        </label>
        <label class="grow">${t("when")}
          <select id="when">
            <option value="now" ${f.when === "now" ? "selected" : ""}>${t("now")}</option>
            <option value="later" ${f.when === "later" ? "selected" : ""}>${t("schedule")}</option>
          </select>
        </label>
      </div>
      <input id="scheduled-at" type="datetime-local" value="${esc(f.scheduledAt)}" ${f.when === "later" ? "" : "hidden"}>
      <label>${t("notes")}<input id="notes" maxlength="300" placeholder="${esc(t("notesPlaceholder"))}" value="${esc(f.notes)}"></label>
      <h2>${t("chooseVehicle")}</h2>
      ${state.quotes.length ? `<div class="vehicles" role="radiogroup">
        ${state.quotes.map((q) => {
          const v = state.config.vehicles.find((x) => x.type === q.vehicle);
          return `<button type="button" class="vehicle ${f.vehicle === q.vehicle ? "selected" : ""}" data-vehicle="${q.vehicle}" role="radio" aria-checked="${f.vehicle === q.vehicle}">
            <span class="v-name">${esc(vehicleName(q.vehicle))}</span>
            <span class="v-cap muted small">${t("capacity", { kg: v.capacityKg.toLocaleString() })}</span>
            <span class="v-fare">${money(q.total)}</span>
          </button>`;
        }).join("")}
      </div>
      <p class="muted small">${t("km", { km: state.quotes[0].distanceKm })} (${t(state.quotes[0].distanceSource === "road" ? "byRoad" : "estimated")}) · ${t("minutes", { min: state.quotes[0].durationMin })}
        ${state.quotes[0].nightSurcharge ? ` · ${t("night")}` : ""}</p>
      <p class="muted small">${t("fixedFare")}</p>` : `<p class="muted">${t("getQuotes")}</p>`}
      <button class="btn-primary" type="submit" ${quote ? "" : "disabled"}>${quote ? t("book", { fare: money(quote.total) }) : t("chooseVehicle")}</button>
    </form>`;
  loadNearbyText();
  bindCustomerForm();
}

function loadNearbyText() {
  const el = $("#nearby");
  if (el) el.textContent = state.nearby.length ? t("nearbyDrivers", { n: state.nearby.length }) : t("noNearby");
}

function bindCustomerForm() {
  const f = state.form;
  for (const box of app.querySelectorAll(".place")) {
    box.addEventListener("focusin", () => {
      f.field = box.dataset.field;
      for (const b of app.querySelectorAll(".place")) b.classList.toggle("place-active", b === box);
    });
  }
  for (const input of app.querySelectorAll(".place-search")) {
    let timer;
    input.addEventListener("input", () => {
      clearTimeout(timer);
      const q = input.value.trim();
      const list = $(`#results-${input.dataset.field}`);
      if (q.length < 3) return (list.hidden = true);
      timer = setTimeout(async () => {
        list.hidden = false;
        list.innerHTML = `<li class="muted">${t("searching")}</li>`;
        try {
          const rows = await searchPlaces(q, state.myLocation ?? f.pickup);
          list.innerHTML = rows.length
            ? rows.map((r, i) => `<li><button type="button" data-i="${i}">${esc(r.address)}</button></li>`).join("")
            : `<li class="muted">${t("noResults")}</li>`;
          for (const b of list.querySelectorAll("button")) b.onclick = () => setPlace(input.dataset.field, rows[Number(b.dataset.i)]);
        } catch {
          list.innerHTML = `<li class="muted">${t("noResults")}</li>`;
        }
      }, 450);
    });
  }
  $("#use-location").onclick = () => {
    if (!navigator.geolocation) return toast(t("locationOff"));
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        state.myLocation = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setPlace("pickup", { ...state.myLocation, address: t("useMyLocation") });
      },
      () => toast(t("locationOff")),
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  };
  const setHelpers = (n) => {
    f.helpers = Math.max(0, Math.min(state.config.maxHelpers, n));
    $("#helpers").textContent = f.helpers;
    loadQuotes();
  };
  $("#h-minus").onclick = () => setHelpers(f.helpers - 1);
  $("#h-plus").onclick = () => setHelpers(f.helpers + 1);
  $("#when").onchange = (e) => {
    f.when = e.target.value;
    $("#scheduled-at").hidden = f.when !== "later";
    loadQuotes();
  };
  $("#scheduled-at").onchange = (e) => {
    f.scheduledAt = e.target.value;
    loadQuotes();
  };
  $("#notes").oninput = (e) => (f.notes = e.target.value);
  for (const b of app.querySelectorAll("[data-vehicle]")) {
    b.onclick = () => {
      f.vehicle = b.dataset.vehicle;
      renderPanel();
      loadNearby();
    };
  }
  $("#book-form").onsubmit = (e) => {
    e.preventDefault();
    guarded(async () => {
      const res = await api("POST", "/api/bookings", {
        vehicleType: f.vehicle,
        pickup: f.pickup,
        dropoff: f.dropoff,
        helpers: f.helpers,
        notes: f.notes,
        scheduledAt: f.when === "later" && f.scheduledAt ? new Date(f.scheduledAt).toISOString() : null,
      });
      state.booking = res.booking;
      state.map?.setOthers([], "green", "");
      renderPanel();
    });
  };
}

function timeline(b) {
  if (b.status === "cancelled") return `<p class="chip chip-red">${t("status_cancelled")}</p>`;
  const at = STEPS.indexOf(b.status);
  return `<ol class="timeline">${STEPS.map((s, i) => `<li class="${i < at ? "done" : i === at ? "current" : ""}">${t(`status_${s}`)}</li>`).join("")}</ol>`;
}

function bookingSummary(b) {
  return `
    <dl class="summary">
      <div><dt>${t("pickup")}</dt><dd>${esc(b.pickup.address)}</dd></div>
      <div><dt>${t("dropoff")}</dt><dd>${esc(b.dropoff.address)}</dd></div>
      <div><dt>${t("fare")}</dt><dd><strong>${money(b.fareTotal)}</strong> · ${esc(vehicleName(b.vehicleType))}${b.helpers ? ` · ${t("helpersN", { n: b.helpers })}` : ""}</dd></div>
      <div><dt>${t("distance")}</dt><dd>${t("km", { km: b.distanceKm })}</dd></div>
      <div><dt>${t("when")}</dt><dd>${b.scheduledAt ? t("scheduledFor", { time: dateTime(b.scheduledAt) }) : t("asap")}</dd></div>
      ${b.notes ? `<div><dt>${t("notesShort")}</dt><dd>${esc(b.notes)}</dd></div>` : ""}
    </dl>`;
}

function renderCustomerBooking(panel) {
  const b = state.booking;
  const d = b.counterpart;
  state.map?.set("pickup", b.pickup, "green", "A");
  state.map?.set("dropoff", b.dropoff, "red", "B");
  state.map?.line(b.pickup, b.dropoff);
  state.map?.set("driver", d?.location ?? null, "blue", "🚚");
  state.map?.fit([b.pickup, b.dropoff, d?.location]);
  const canCancel = CANCELLABLE.customer.includes(b.status);
  panel.innerHTML = `
    <div class="stack">
      <h2>${t("yourBooking")} #${b.id}</h2>
      ${timeline(b)}
      ${b.status === "requested" ? `<p class="muted pulse">${t("findingDriver")}</p>` : ""}
      ${!["delivered", "cancelled"].includes(b.status) ? alertsButton() : ""}
      ${d ? `<div class="person">
        <div><strong>${esc(d.name)}</strong> · ${esc(d.plate)}<br>
          <span class="muted small">${esc(vehicleName(d.vehicleType))}${d.rating ? ` · ★ ${d.rating}` : ""} · ${t("trips")}: ${d.trips}</span></div>
        ${d.phone ? `<a class="btn-secondary" href="tel:${esc(d.phone)}">📞 ${t("call")}</a>` : ""}
      </div>` : ""}
      ${bookingSummary(b)}
      ${b.status === "delivered" ? ratingBlock(b) : ""}
      ${canCancel ? `<button class="btn-danger" id="cancel" type="button">${t("cancel")}</button>` : ""}
      ${["delivered", "cancelled"].includes(b.status) ? `<button class="btn-primary" id="new-booking" type="button">${t("bookAgain")}</button>` : ""}
    </div>`;
  const cancel = $("#cancel");
  if (cancel) cancel.onclick = () => confirm(t("confirmCancel")) && guarded(async () => {
    state.booking = (await api("POST", `/api/bookings/${b.id}/cancel`)).booking;
    renderPanel();
  });
  const again = $("#new-booking");
  if (again) again.onclick = () => {
    state.booking = null;
    state.form = { ...state.form, pickup: null, dropoff: null, field: "pickup", vehicle: null, notes: "" };
    state.quotes = [];
    for (const k of ["pickup", "dropoff", "driver"]) state.map?.set(k, null);
    state.map?.line(null, null);
    renderPanel();
    loadNearby();
  };
  bindRating(b);
  bindAlerts();
}

function ratingBlock(b) {
  if (b.rating) return `<p class="chip chip-green">${t("rateThanks")} · ${"★".repeat(b.rating)}</p>`;
  return `
    <form id="rate-form" class="stack rate">
      <strong>${t("rate")}</strong>
      <div class="stars" role="radiogroup">${[1, 2, 3, 4, 5].map((n) => `<label><input type="radio" name="rating" value="${n}" ${n === 5 ? "checked" : ""}><span>★</span></label>`).join("")}</div>
      <input name="comment" maxlength="300" placeholder="${esc(t("comment"))}">
      <button class="btn-secondary" type="submit">${t("send")}</button>
    </form>`;
}

function bindRating(b) {
  const form = $("#rate-form");
  if (!form) return;
  form.onsubmit = (e) => {
    e.preventDefault();
    guarded(async () => {
      const res = await api("POST", `/api/bookings/${b.id}/rate`, { rating: Number(form.rating.value), comment: form.comment.value });
      if (state.booking?.id === b.id) state.booking = res.booking;
      state.history = state.history.map((x) => (x.id === b.id ? res.booking : x));
      renderPanel();
    });
  };
}

// ---------------- driver ----------------

async function startDriver() {
  await guarded(async () => {
    state.booking = (await api("GET", "/api/bookings/active")).booking;
  });
  renderPanel();
  if (state.user.driver.online) startSharingLocation();
  loadRequests();
  state.timers.push(setInterval(loadRequests, 30_000));
}

function startSharingLocation() {
  if (!navigator.geolocation || state.geoWatch !== null) return;
  state.geoWatch = navigator.geolocation.watchPosition(
    (pos) => {
      state.geoOk = true;
      sendLocation({ lat: pos.coords.latitude, lng: pos.coords.longitude });
    },
    () => {
      state.geoOk = false;
      renderPanel();
    },
    { enableHighAccuracy: true, maximumAge: 10_000, timeout: 20_000 },
  );
}

function stopSharingLocation() {
  if (state.geoWatch !== null) navigator.geolocation.clearWatch(state.geoWatch);
  state.geoWatch = null;
}

async function sendLocation(point, force = false) {
  state.myLocation = point;
  state.map?.set("me", point, "blue", "🚚");
  const now = Date.now();
  if (!force && now - state.lastSent < 10_000) return; // at most one update every 10 seconds
  state.lastSent = now;
  try {
    await api("POST", "/api/driver/location", point);
    if (!state.booking) loadRequests();
  } catch { /* retried on the next position */ }
}

function setDriverLocationManually(point) {
  if (state.geoOk) return;
  sendLocation(point, true).then(renderPanel);
}

async function loadRequests() {
  if (state.user?.role !== "driver" || state.booking) return;
  try {
    const res = await api("GET", "/api/driver/requests");
    state.requests = res.requests;
    if (state.tab === "main") renderPanel();
  } catch { /* keep the old list */ }
}

function renderDriverMain() {
  const panel = $("#panel");
  if (!panel) return;
  const d = state.user.driver;
  const stats = d.stats;
  if (d.status !== "verified" && !state.booking) {
    const pending = d.status === "pending";
    panel.innerHTML = `
      <div class="notice ${pending ? "notice-yellow" : "notice-red"}">
        <h2>${t(pending ? "pendingTitle" : "suspendedTitle")}</h2>
        <p>${t(pending ? "pendingBody" : "suspendedBody")}</p>
        ${!pending && d.reviewNote ? `<p class="small"><strong>${t("reason")}:</strong> ${esc(d.reviewNote)}</p>` : ""}
        <p class="muted small">${esc(vehicleName(d.vehicleType))} · ${esc(d.plate)}</p>
      </div>`;
    return;
  }
  const header = `
    <div class="driver-head">
      <button id="online" class="toggle ${d.online ? "on" : ""}" type="button" aria-pressed="${d.online}">
        <span class="dot"></span>${d.online ? t("online") : t("offline")}
      </button>
      <div class="stats">
        <div><span class="muted small">${t("trips")}</span><strong>${stats.trips}</strong></div>
        <div><span class="muted small">${t("earnings")}</span><strong>${money(stats.earnings)}</strong></div>
        <div><span class="muted small">${t("rating")}</span><strong>${stats.rating ? `★ ${Math.round(stats.rating * 10) / 10}` : "–"}</strong></div>
      </div>
    </div>
    ${d.online ? alertsButton() : ""}
    ${d.online ? `<p class="small ${state.geoOk ? "muted" : "warn"}">${state.geoOk ? t("locationOn") : `${t("locationOff")}. ${t("chooseOnMap")}.`}</p>` : ""}`;
  if (state.booking) {
    panel.innerHTML = header + driverJob(state.booking);
    bindDriverJob(state.booking);
  } else {
    for (const k of ["pickup", "dropoff"]) state.map?.set(k, null);
    state.map?.line(null, null);
    state.map?.setOthers(d.online ? state.requests.map((r) => r.pickup) : [], "green", "📦");
    panel.innerHTML = header + `
      <h2>${t("openJobs")}</h2>
      ${!d.online ? `<p class="muted">${t("goOnline")}</p>` : state.requests.length === 0 ? `<p class="muted">${t("noJobs")}</p>` : `
      <ul class="jobs">${state.requests.map((r) => `
        <li class="job">
          <div class="job-top"><strong>${money(r.fareTotal)}</strong>
            <span class="muted small">${r.distanceToPickupKm != null ? t("away", { km: r.distanceToPickupKm }) : ""}</span></div>
          <div class="small">🟢 ${esc(r.pickup.address)}</div>
          <div class="small">🔴 ${esc(r.dropoff.address)}</div>
          <div class="muted small">${t("km", { km: r.distanceKm })}${r.helpers ? ` · ${t("helpersN", { n: r.helpers })}` : ""} · ${r.scheduledAt ? t("scheduledFor", { time: dateTime(r.scheduledAt) }) : t("asap")}</div>
          ${r.notes ? `<div class="small">“${esc(r.notes)}”</div>` : ""}
          <button class="btn-primary" data-accept="${r.id}" type="button">${t("accept")}</button>
        </li>`).join("")}</ul>`}`;
    for (const b of panel.querySelectorAll("[data-accept]")) {
      b.onclick = () => guarded(async () => {
        b.disabled = true;
        state.booking = (await api("POST", `/api/bookings/${b.dataset.accept}/accept`)).booking;
        renderPanel();
      }).finally(() => (b.disabled = false));
    }
  }
  bindAlerts();
  $("#online").onclick = () => guarded(async () => {
    const next = !state.user.driver.online;
    state.user = (await api("POST", "/api/driver/online", { online: next })).user;
    if (next) startSharingLocation();
    else stopSharingLocation();
    renderPanel();
    loadRequests();
  });
}

function driverJob(b) {
  const c = b.counterpart;
  const next = NEXT[b.status];
  const target = ["accepted"].includes(b.status) ? b.pickup : b.dropoff;
  state.map?.setOthers([], "green", "");
  state.map?.set("pickup", b.pickup, "green", "A");
  state.map?.set("dropoff", b.dropoff, "red", "B");
  state.map?.line(b.pickup, b.dropoff);
  state.map?.fit([b.pickup, b.dropoff, state.myLocation]);
  return `
    <div class="stack">
      <h2>#${b.id} · ${t(`status_${b.status}`)}</h2>
      ${timeline(b)}
      <div class="person">
        <div><span class="muted small">${t("customer")}</span><br><strong>${esc(c?.name)}</strong></div>
        ${c?.phone ? `<a class="btn-secondary" href="tel:${esc(c.phone)}">📞 ${t("call")}</a>` : ""}
      </div>
      ${bookingSummary(b)}
      <a class="btn-secondary" target="_blank" rel="noopener" href="${esc(directionsUrl(target, state.myLocation))}">🧭 ${t("navigate")}</a>
      ${next ? `<button class="btn-primary" id="next-step" type="button">${t(`next_${next}`)}</button>` : ""}
      ${CANCELLABLE.driver.includes(b.status) ? `<button class="btn-danger" id="cancel" type="button">${t("cancel")}</button>` : ""}
    </div>`;
}

function bindDriverJob(b) {
  const next = $("#next-step");
  if (next) next.onclick = () => guarded(async () => {
    next.disabled = true;
    const res = await api("POST", `/api/bookings/${b.id}/status`, { status: NEXT[b.status] });
    state.booking = res.booking.status === "delivered" ? null : res.booking;
    if (!state.booking) {
      toast(t("status_delivered"));
      await refreshMe();
      loadRequests();
    }
    renderPanel();
  });
  const cancel = $("#cancel");
  if (cancel) cancel.onclick = () => confirm(t("confirmCancel")) && guarded(async () => {
    await api("POST", `/api/bookings/${b.id}/cancel`);
    state.booking = null;
    renderPanel();
    loadRequests();
  });
}

// ---------------- history ----------------

async function renderHistory() {
  const panel = $("#panel");
  panel.innerHTML = `<p class="muted">…</p>`;
  await guarded(async () => {
    state.history = (await api("GET", "/api/bookings/history")).bookings;
  });
  if (state.tab !== "history") return;
  panel.innerHTML = state.history.length === 0 ? `<p class="muted">${t("noHistory")}</p>` : `
    <ul class="history">${state.history.map((b) => `
      <li>
        <div class="job-top"><strong>${money(b.fareTotal)}</strong>
          <span class="chip ${b.status === "delivered" ? "chip-green" : b.status === "cancelled" ? "chip-red" : "chip-yellow"}">${t(`status_${b.status}`)}</span></div>
        <div class="small">${esc(b.pickup.address)} → ${esc(b.dropoff.address)}</div>
        <div class="muted small">${dateTime(b.createdAt)} · ${esc(vehicleName(b.vehicleType))}${b.counterpart?.name ? ` · ${esc(b.counterpart.name)}` : ""}${b.rating ? ` · ${"★".repeat(b.rating)}` : ""}</div>
        ${state.user.role === "customer" && b.status === "delivered" && !b.rating ? `<button class="btn-link" data-rate="${b.id}" type="button">${t("rate")}</button>` : ""}
      </li>`).join("")}</ul>`;
  for (const btn of panel.querySelectorAll("[data-rate]")) {
    btn.onclick = () => {
      state.booking = state.history.find((x) => x.id === Number(btn.dataset.rate));
      state.tab = "main";
      for (const x of app.querySelectorAll("[data-tab]")) x.setAttribute("aria-selected", String(x.dataset.tab === "main"));
      renderPanel();
    };
  }
}

// ---------------- phone notifications ----------------

const pushSupported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

async function checkAlerts() {
  if (!pushSupported()) return;
  try {
    const reg = await navigator.serviceWorker.ready;
    state.alertsOn = Boolean(await reg.pushManager.getSubscription()) && Notification.permission === "granted";
  } catch { state.alertsOn = false; }
}

function alertsButton() {
  if (!pushSupported() || state.alertsOn || Notification.permission === "denied") return "";
  return `<button class="btn-secondary alerts" id="alerts" type="button">🔔 ${t(state.user.role === "driver" ? "alertsDriver" : "alertsCustomer")}</button>`;
}

function bindAlerts() {
  const btn = $("#alerts");
  if (!btn) return;
  btn.onclick = () => guarded(async () => {
    if ((await Notification.requestPermission()) !== "granted") return toast(t("alertsBlocked"));
    const reg = await navigator.serviceWorker.ready;
    const { publicKey } = await api("GET", "/api/push/key");
    const sub = (await reg.pushManager.getSubscription()) ??
      (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(atob(publicKey.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)) }));
    await api("POST", "/api/push/subscribe", sub.toJSON());
    state.alertsOn = true;
    btn.remove();
    toast(t("alertsOn"));
  });
}

// ---------------- operator (TransGoods office) ----------------

const office = { tab: "overview", driverFilter: "pending", bookingFilter: "" };
const ACTIVE = ["requested", "accepted", "arrived", "loading", "in_transit"];

function renderOffice() {
  app.innerHTML = `
    <nav class="tabs" role="tablist">
      ${["overview", "drivers", "bookings"].map((k) => `<button role="tab" data-otab="${k}" aria-selected="${office.tab === k}">${t(k === "overview" ? "office_tab" : `${k}_tab`)}</button>`).join("")}
    </nav>
    <section id="office" class="card office"></section>`;
  for (const b of app.querySelectorAll("[data-otab]")) {
    b.onclick = () => {
      office.tab = b.dataset.otab;
      for (const x of app.querySelectorAll("[data-otab]")) x.setAttribute("aria-selected", String(x === b));
      renderOfficePanel();
    };
  }
  state.closeEvents = connectEvents({ booking: () => office.tab !== "drivers" && renderOfficePanel() });
  state.timers.push(setInterval(() => office.tab === "overview" && renderOfficePanel(), 60_000));
  renderOfficePanel();
}

function renderOfficePanel() {
  if (office.tab === "drivers") return renderOfficeDrivers();
  if (office.tab === "bookings") return renderOfficeBookings();
  return renderOfficeOverview();
}

function statTiles(o) {
  const n = (k) => o.bookings[k] ?? 0;
  const total = Object.values(o.bookings).reduce((a, b) => a + b, 0);
  const tiles = [
    [t("bookingsN"), total], [t("activeN"), ACTIVE.reduce((a, k) => a + n(k), 0)], [t("deliveredN"), n("delivered")],
    [t("cancelledN"), n("cancelled")], [t("deliveredFares"), money(o.deliveredFares)],
  ];
  return `<div class="tiles">${tiles.map(([label, v]) => `<div class="tile"><span class="muted small">${label}</span><strong>${v}</strong></div>`).join("")}</div>`;
}

async function renderOfficeOverview() {
  const box = $("#office");
  await guarded(async () => {
    const { today, last7Days } = await api("GET", "/api/admin/overview");
    if (office.tab !== "overview") return;
    const d = today.drivers;
    box.innerHTML = `
      <h2>${t("today")}</h2>${statTiles(today)}
      <h2>${t("last7")}</h2>${statTiles(last7Days)}
      <h2>${t("drivers_tab")}</h2>
      <div class="tiles">
        <button class="tile tile-link" data-goto="pending" type="button"><span class="muted small">${t("dstatus_pending")}</span><strong>${d.pending}</strong></button>
        <div class="tile"><span class="muted small">${t("dstatus_verified")}</span><strong>${d.verified}</strong></div>
        <div class="tile"><span class="muted small">${t("driversOnline")}</span><strong>${d.online}</strong></div>
        <div class="tile"><span class="muted small">${t("dstatus_suspended")}</span><strong>${d.suspended}</strong></div>
        <div class="tile"><span class="muted small">${t("customersN")}</span><strong>${today.customers}</strong></div>
      </div>`;
    box.querySelector("[data-goto]").onclick = () => {
      office.driverFilter = "pending";
      app.querySelector('[data-otab="drivers"]').click();
    };
  });
}

function filterBar(name, options, current) {
  return `<div class="filters" role="radiogroup">${options.map(([v, label]) => `<button type="button" class="chip ${v === current ? "chip-on" : ""}" data-${name}="${v}" role="radio" aria-checked="${v === current}">${label}</button>`).join("")}</div>`;
}

async function renderOfficeDrivers() {
  const box = $("#office");
  await guarded(async () => {
    const q = office.driverFilter ? `?status=${office.driverFilter}` : "";
    const { drivers } = await api("GET", `/api/admin/drivers${q}`);
    if (office.tab !== "drivers") return;
    const chip = { pending: "chip-yellow", verified: "chip-green", suspended: "chip-red" };
    box.innerHTML = filterBar("dfilter", [["pending", t("dstatus_pending")], ["verified", t("dstatus_verified")], ["suspended", t("dstatus_suspended")], ["", t("all")]], office.driverFilter) +
      (drivers.length === 0 ? `<p class="muted">${t("noDrivers")}</p>` : `<ul class="history">${drivers.map((d) => `
        <li>
          <div class="job-top"><strong>${esc(d.name)}</strong><span class="chip ${chip[d.status]}">${t(`dstatus_${d.status}`)}</span></div>
          <div class="small">${esc(vehicleName(d.vehicleType))} · ${esc(d.plate)} · <a href="tel:${esc(d.phone)}">${esc(d.phone)}</a></div>
          <div class="small">${t("cnic")}: <strong>${esc(d.cnic ?? "–")}</strong> · ${t("licenceNo")}: <strong>${esc(d.licenceNo ?? "–")}</strong></div>
          <div class="muted small">${t("registered")}: ${dateTime(d.registeredAt)} · ${t("trips")}: ${d.trips}${d.rating ? ` · ★ ${d.rating}` : ""}${d.online ? ` · ${t("online")}` : ""}${d.busy ? ` · ${t("busy")}` : ""}</div>
          ${d.reviewNote && d.status !== "verified" ? `<div class="small">${t("reason")}: ${esc(d.reviewNote)}</div>` : ""}
          <div class="actions">
            ${d.status !== "verified" ? `<button class="btn-primary" data-verify="${d.id}" type="button">${t(d.status === "suspended" ? "reinstate" : "verify")}</button>` : ""}
            ${d.status !== "suspended" ? `<button class="btn-danger" data-suspend="${d.id}" type="button">${t("suspend")}</button>` : ""}
          </div>
        </li>`).join("")}</ul>`);
    for (const b of box.querySelectorAll("[data-dfilter]")) b.onclick = () => { office.driverFilter = b.dataset.dfilter; renderOfficeDrivers(); };
    for (const b of box.querySelectorAll("[data-verify]")) {
      b.onclick = () => guarded(async () => {
        await api("POST", `/api/admin/drivers/${b.dataset.verify}/verify`, {});
        renderOfficeDrivers();
      });
    }
    for (const b of box.querySelectorAll("[data-suspend]")) {
      b.onclick = () => {
        const note = prompt(t("suspendReason"));
        if (!note) return;
        guarded(async () => {
          await api("POST", `/api/admin/drivers/${b.dataset.suspend}/suspend`, { note });
          renderOfficeDrivers();
        });
      };
    }
  });
}

async function renderOfficeBookings() {
  const box = $("#office");
  await guarded(async () => {
    const q = office.bookingFilter ? `?status=${office.bookingFilter}` : "";
    const { bookings } = await api("GET", `/api/admin/bookings${q}`);
    if (office.tab !== "bookings") return;
    box.innerHTML = filterBar("bfilter", [["", t("all")], ...STEPS.map((s) => [s, t(`status_${s}`)]), ["cancelled", t("status_cancelled")]], office.bookingFilter) +
      (bookings.length === 0 ? `<p class="muted">${t("noBookings")}</p>` : `<ul class="history">${bookings.map((b) => `
        <li>
          <div class="job-top"><strong>#${b.id} · ${money(b.fareTotal)}</strong>
            <span class="chip ${b.status === "delivered" ? "chip-green" : b.status === "cancelled" ? "chip-red" : "chip-yellow"}">${t(`status_${b.status}`)}</span></div>
          <div class="small">${esc(b.pickup)} → ${esc(b.dropoff)}</div>
          <div class="muted small">${dateTime(b.createdAt)} · ${esc(vehicleName(b.vehicleType))} · ${t("km", { km: b.distanceKm })} · ${t("customer")}: ${esc(b.customer)}${b.driver ? ` · ${t("driver")}: ${esc(b.driver)}` : ""}${b.rating ? ` · ${"★".repeat(b.rating)}` : ""}</div>
          ${ACTIVE.includes(b.status) ? `<div class="actions"><button class="btn-danger" data-stop="${b.id}" type="button">${t("stopTrip")}</button></div>` : ""}
        </li>`).join("")}</ul>`);
    for (const b of box.querySelectorAll("[data-bfilter]")) b.onclick = () => { office.bookingFilter = b.dataset.bfilter; renderOfficeBookings(); };
    for (const b of box.querySelectorAll("[data-stop]")) {
      b.onclick = () => {
        const reason = prompt(t("cancelReason"));
        if (!reason) return;
        guarded(async () => {
          await api("POST", `/api/admin/bookings/${b.dataset.stop}/cancel`, { reason });
          renderOfficeBookings();
        });
      };
    }
  });
}

// ---------------- start ----------------

async function start() {
  try {
    state.config ??= await api("GET", "/api/config");
  } catch (err) {
    app.innerHTML = `<p class="card">${esc(errorText(err))}</p>`;
    return;
  }
  try {
    state.user ??= (await api("GET", "/api/me")).user;
  } catch {
    return showAuth();
  }
  state.tab = "main";
  renderShell();
}

$("#lang-toggle").onclick = () => {
  setLang(getLang() === "ur" ? "en" : "ur");
  if (state.user) renderShell();
  else showAuth();
};

$("#logout").onclick = async () => {
  try { await api("POST", "/api/auth/logout"); } catch { /* sign out locally anyway */ }
  state.user = null;
  state.booking = null;
  showAuth();
};

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));
}

start();
