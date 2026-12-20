# Changelog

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
