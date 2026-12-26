# Changelog

## 2.4.0 (December 2026)

Fares by road.

- Fares use the distance along the roads from OSRM (Open Source Routing Machine) on OpenStreetMap data when `OSRM_URL` is set; travel time is OSRM's car time times 1.3 for loaded vehicles.
- The quote shows the road route on the map and says "by road" or "estimated" next to the distance.
- Quote and booking share a 30-minute route cache, so the booked fare is the quoted fare.
- If OSRM is slow (2.5 s), has no route or is down, the fare falls back to the straight-line estimate; bookings never fail because of routing.
- `deploy/OSRM.md` and an optional `osrm` service in `compose.yaml` (profile `routing`) to run OSRM with the Pakistan map.
- 36 server tests (was 32); the browser test now checks the road route and its distance on the page.

## 2.3.0 (December 2026)

Phone notifications and a security review.

- Phone notifications through Web Push, with no paid service: drivers get new jobs for their vehicle, customers get driver on the way, arrived, on the way and delivered, and both are told about cancellations. Messages are encrypted for each browser (RFC 8291) and signed with VAPID (RFC 8292); only browser push services are accepted as endpoints, and dropped subscriptions are removed.
- Fixed: behind Caddy every request seemed to come from the proxy, so the limit of 20 SMS codes an hour applied to all users together. The client address now comes from `X-Forwarded-For` when `TRUST_PROXY=1` (set in `compose.yaml`) and is ignored otherwise.
- Sessions move from `localStorage` to an `HttpOnly`, `SameSite=Strict` cookie (`Secure` in production). Cookie-signed changes from another site are refused, and the session token is no longer accepted in the URL (the live stream uses the cookie).
- Leaflet is served from the app instead of unpkg.com; the Content Security Policy now allows scripts and styles only from the app itself.
- Runs on Node 22.18+ without experimental flags; the Docker image uses Node 24 LTS.
- Browser test with Playwright: sign-up with an SMS code, booking, and every trip step arriving live.
- 32 automated server tests (was 27) and 1 browser test.

## 2.2.0 (December 2026)

Ready to run for real users.

- Sign-up needs a 6-digit SMS code, so a number can only be registered by its owner.
- "Forgot password?": reset with an SMS code; the old sessions are signed out.
- Codes are stored as hashes, expire after 10 minutes, can be sent once a minute and 5 times an hour, and lock after 5 wrong tries.
- SMS providers: `console` for development and `webhook` for any SMS gateway.
- Production setup with Docker Compose and Caddy (automatic HTTPS), `.env.example` and a health check.
- Daily database backups, keeping the newest 14, and `npm run backup`.
- 26 automated tests (was 23).

## 2.1.0 (December 2026)

Driver checks and an office dashboard.

- New `operator` role for the TransGoods office, created with `npm run create-operator`.
- Drivers give their CNIC and driving licence number when they sign up and start as pending; they can go online and accept jobs only after the office verifies them.
- The office can suspend a driver with a reason (the driver goes offline at once and is told why) and reinstate them.
- Office dashboard in English and Urdu: today's and the last 7 days' bookings and delivered fares, drivers by status and online, the driver list and all bookings.
- The office can cancel a booking at any step before delivery, with a reason.
- Databases from 2.0.0 are upgraded on start; existing drivers stay verified.
- 23 automated tests (was 18), including the database upgrade.

## 2.0.0 (December 2026)

Complete rebuild of the 2019 app.

- Customer and driver apps in one installable web app (PWA) for Android and iPhone, in English and Urdu.
- Fixed fare calculated on the server before booking and locked on the booking: base fare, distance, loading helpers and a 10% night charge.
- Booking life cycle with checked steps: requested, accepted, arrived, loading, on the way, delivered or cancelled.
- Live driver location and job updates over Server-Sent Events.
- Nearest-driver matching by vehicle type, scheduled bookings, ratings, trip history and driver earnings.
- Node.js 22 server with SQLite, no third-party packages; scrypt password hashing, hashed session tokens, login rate limiting and a strict Content Security Policy.
- 18 automated tests and a GitHub Actions workflow.

## 1.0.0 (2019)

Final-year BSCS project: Android app (Java, Firebase) for booking loaders, Mazda and trucks in Faisalabad, with Google Maps location.
