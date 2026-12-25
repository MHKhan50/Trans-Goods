# TransGoods

**Book a loader, pickup, Mazda or truck for moving goods, with a fixed fare and live tracking.**

Version `2.2.0` · Node.js 22 · SQLite · installable web app (PWA) · English and Urdu · MIT licence

Every day people in Faisalabad move house, shift a shop or send stock across the city. Finding a loader or a Mazda usually means going to a stand, bargaining, and hoping the driver turns up. TransGoods puts that on the phone: the customer sets pickup and drop-off, sees one fixed price for each vehicle, books, and watches the driver come. Drivers see nearby jobs for their vehicle, accept one, and move it step by step until delivery.

Version 1 was my final-year BSCS project in 2019 (Android, Java and Firebase). Version 2 is a full rebuild of the same idea with a modern stack, a fare that cannot be changed by the app, and automated tests.

## What it does

**Customer**
- Pickup and drop-off by place search, current location or a tap on the map.
- One fixed fare for each vehicle before booking, worked out on the server: base fare, distance, loading helpers (mazdoor) and a 10% night charge from 22:00 to 06:00.
- Book now or schedule up to 14 days ahead, with notes for the driver.
- Live status (requested, driver on the way, arrived, loading, on the way, delivered) and the driver's live position on the map.
- Driver name, number plate, rating and a call button once a driver accepts; the phone number is hidden again after the trip.
- Cancel before loading starts; rate the driver after delivery; trip history.

**Driver**
- Go online or offline; location is shared every 10 seconds while online.
- Open jobs for the driver's own vehicle type, nearest first, updated live.
- Accept a job (only one driver can win it), get directions in Google Maps, and move through the steps.
- Trips, earnings and average rating.

**TransGoods office (operator)**
- Checks each new driver's CNIC and driving licence and verifies them; a driver cannot go online or accept a job before that.
- Suspends a driver with a reason (the driver is taken offline at once and sees the reason) and reinstates them later.
- Sees today's and the last 7 days' bookings, delivered fares and drivers online, and every booking with its customer, driver and steps.
- Can cancel any booking before delivery, with a reason, for example when a vehicle breaks down after loading.

![Office overview](docs/screenshots/office-overview.png)

| Drivers waiting for checks | All bookings |
|---|---|
| ![Drivers](docs/screenshots/office-drivers.png) | ![Bookings](docs/screenshots/office-bookings.png) |

**All users**
- Phone notifications even when the app is closed: drivers hear about new jobs for their vehicle, customers about their driver arriving and delivery (Web Push; on iPhone the app must be added to the home screen first).
- Sign-up with a 6-digit SMS code, so nobody can register someone else's number; forgotten passwords are reset the same way.
- English and Urdu (right-to-left), works on Android, iPhone and desktop, can be installed to the home screen and opens offline.

## Vehicles and fares

Tariffs live in [`src/domain/fare.ts`](src/domain/fare.ts) and can be changed for another city.

| Vehicle | Capacity | Base fare | Per km | Minimum |
|---|---|---|---|---|
| Loader rickshaw | 800 kg | Rs 500 | Rs 60 | Rs 800 |
| Suzuki pickup | 1,000 kg | Rs 800 | Rs 80 | Rs 1,200 |
| Mazda (Shehzore) | 3,000 kg | Rs 1,500 | Rs 120 | Rs 2,500 |
| Truck | 8,000 kg | Rs 3,000 | Rs 180 | Rs 5,000 |

Each loading helper adds Rs 500. Distance is measured along the roads with OSRM on OpenStreetMap data when `OSRM_URL` is set ([deploy/OSRM.md](deploy/OSRM.md)), and the map shows the route; otherwise, or if the routing server does not answer, it is the straight-line distance times 1.3, a usual detour factor for city roads, and the app says "estimated". No paid service is needed either way. The total is rounded up to the next Rs 10.

## Run it

You need Node.js 22.18 or newer (Node 24 LTS in the Docker image). There is nothing to install to run it: the server uses only Node's built-in modules, including `node:sqlite`, which Node still marks as experimental; all database access is in one file (`src/db.ts`), so it can be swapped for another SQLite driver.

```bash
git clone https://github.com/MHKhan50/Trans-Goods.git
cd Trans-Goods
npm run seed     # optional: demo office, customer and drivers around Faisalabad
npm start        # http://localhost:3000
```

Demo accounts (after `npm run seed`), all with password `demo-pass`: office `0300 0000000`, customer `0300 0000001`, verified drivers `0300 0000002` to `0300 0000007`, and a new driver `0300 0000008` waiting for verification. Open the customer in one browser window and a driver in a private window to see a full trip.

To try it on a phone on the same Wi-Fi, open `http://<your-computer-ip>:3000`. Browsers share location only on `localhost` or over HTTPS, so for real use deploy behind HTTPS.

## Put it online

On any Linux server with Docker (a small VPS is enough) and a domain pointing at it:

```bash
cp .env.example .env        # fill in DOMAIN and the SMS gateway
docker compose up -d        # app + Caddy, which gets the HTTPS certificate by itself
docker compose exec -e OPERATOR_PASSWORD='a-long-password' app npm run create-operator -- "TransGoods office" 03001234567
```

- **HTTPS** is needed because phones share location only over HTTPS; Caddy handles the certificate.
- **SMS codes:** with `SMS_PROVIDER=webhook` the server POSTs `{"to": "+923001234567", "text": "..."}` to `SMS_WEBHOOK_URL`, so any Pakistani SMS gateway can be connected with a small adapter. Without it, codes are only printed in the server log (fine for testing, not for real users).
- **Backups:** a copy of the database is written to `/data/backups` at start and every 24 hours, keeping the newest 14 (`BACKUP_KEEP`). `npm run backup` makes one by hand.

Settings: `PORT` (default 3000), `DB_PATH` (default `data/transgoods.db`), `SMS_PROVIDER`, `SMS_WEBHOOK_URL`, `SMS_WEBHOOK_TOKEN`, `BACKUP_DIR`, `BACKUP_KEEP`, and `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` for phone notifications (if not set, a key pair is made once and kept in the database).

Create the office account for a real deployment (operators cannot sign up in the app):

```bash
OPERATOR_PASSWORD='a-long-password' npm run create-operator -- "TransGoods office" 03001234567
```

A database from version 2.0.0 is upgraded when the server starts; drivers who were already registered stay verified.

## Tests

```bash
npm test                                        # 36 server tests, no install needed
npm install && CHROME_PATH=/path/to/chrome npm run e2e   # browser test
```

36 tests cover the fare rules, road routing with OSRM (including timeouts and fallback), booking steps, matching, input checks, the database upgrade, backups and the full API: SMS codes and password reset, encrypted phone notifications, two drivers racing for one job, live events, cancelling, rating, driver verification, the office dashboard, access rules, the session cookie, cross-site request refusal and client addresses behind the proxy. A browser test (Playwright with Chrome) signs a customer up with an SMS code, books a pickup on a road route, and follows the driver's accept, arrival, loading, trip and delivery live on the page. GitHub Actions runs the server tests on Node 22 and 24 and the browser test on Node 24.

## How it is built

```
src/
  domain/        rules with no I/O: fares, distance, booking steps, matching, validation
  db.ts          SQLite tables and queries (node:sqlite)
  auth.ts        scrypt passwords, session tokens, login rate limit
  events.ts      Server-Sent Events for live updates
  http.ts        JSON, static files and security headers
  server.ts      REST API
  seed.ts        demo data
  create-operator.ts  creates the office account
  sms.ts         SMS providers for one-time codes (console, webhook)
  backup.ts      daily database backups
  push.ts        Web Push with VAPID and encrypted messages (RFC 8291), using only node:crypto
public/          the web app: plain JavaScript modules, Leaflet map, service worker
test/            node:test unit and API tests
```

- **One booking, one driver.** Accepting is a single SQL `UPDATE ... WHERE status = 'requested'`, so if two drivers tap at once only one gets the job.
- **Steps cannot be skipped.** The server only allows the next step, by the right person ([`src/domain/booking.ts`](src/domain/booking.ts)).
- **Only checked drivers work.** A driver is `pending` until the office verifies their CNIC and licence; the server refuses going online and accepting jobs until then, and a suspension takes effect at once.
- **The price is the server's.** The app never sends a fare; the server calculates and stores it.
- **Real phone numbers.** Sign-up and password reset need a one-time SMS code; codes are stored only as hashes, expire in 10 minutes and lock after 5 wrong tries.
- **Sessions.** The browser keeps the session in an `HttpOnly`, `SameSite=Strict` cookie (`Secure` in production), so page scripts cannot read it; a change sent with the cookie from another site is refused. API clients can use a bearer token instead.
- **Client addresses.** Behind Caddy (`TRUST_PROXY=1` in `compose.yaml`) the limits on codes and logins count each client from `X-Forwarded-For`, not the proxy; without a trusted proxy that header is ignored.
- **No third-party scripts.** Leaflet 1.9.4 is served from the app itself (`public/vendor`, BSD-2-Clause), so the Content Security Policy allows scripts and styles only from the app's own origin.
- **Privacy.** Customers see only rounded positions of drivers who are not theirs; phone numbers are shown only during an active trip; passwords use scrypt and only hashes of session tokens are stored.
- **Maps.** OpenStreetMap tiles through Leaflet and place search through Nominatim, both free; if the map cannot load, the app still works with place search.

More detail: [`docs/API.md`](docs/API.md).

## Limits

- Payment is cash to the driver; there is no in-app payment.
- Road distances need an OSRM server with the Pakistan map (free, self-hosted); without one, fares use the straight-line estimate. Traffic is not taken into account.
- The office checks a driver's CNIC and licence by hand (for example against the cards); the app does not connect to NADRA or the licensing authority.
- Place search uses the public Nominatim service, which allows light use only; a busy deployment should use its own geocoder.
- One server process: rate limits and the live event stream are kept in memory, so the app runs as a single instance (enough for a city-sized service; more instances would need a shared store such as Redis).

## Licence

MIT. See [`LICENSE`](LICENSE).

## Authors

**Muzammal Hussain**

Software engineer, data scientist and AI researcher based in Glasgow, United Kingdom (ORCID: [0009-0001-2570-5686](https://orcid.org/0009-0001-2570-5686)).
