# Changelog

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

Final-year BSCS project: Android app (Java, Firebase) for booking loaders, Mazda and trucks in Faisalabad, with Google Maps location. The original code is kept in `legacy-2019/`.
