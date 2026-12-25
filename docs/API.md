# API

All endpoints are JSON. Signed-in calls send the `tg_session` cookie (set by register, login and reset; `HttpOnly`, `SameSite=Strict`) or `Authorization: Bearer <token>`. Changes sent with the cookie must come from the app's own origin.

| Method | Path | Who | What |
|---|---|---|---|
| GET | `/api/health` | anyone | Server status and version |
| GET | `/api/config` | anyone | Vehicle types, tariffs, helper fee |
| POST | `/api/auth/otp` | anyone | `{phone, purpose: "register" or "reset"}`: sends a 6-digit code by SMS (valid 10 minutes, one a minute, 5 an hour per number, 5 wrong tries) |
| POST | `/api/auth/register` | anyone | `{role, name, phone, password, code}`; drivers also send `vehicleType, plate, cnic, licenceNo` → `{token, user}`. New drivers start as `pending` |
| POST | `/api/auth/login` | anyone | `{phone, password}` → `{token, user}` (10 tries per 15 minutes) |
| POST | `/api/auth/reset` | anyone | `{phone, code, password}`: sets a new password, signs out every other session → `{token, user}` |
| POST | `/api/auth/logout` | signed in | Ends the session |
| GET | `/api/me` | signed in | Profile; drivers also get `status` (pending, verified, suspended), trips, earnings and rating |
| POST | `/api/quote` | signed in | `{pickup, dropoff, helpers, scheduledAt?}` → fares for all vehicles |
| GET | `/api/drivers/nearby?lat&lng&vehicle` | customer | Free online drivers within 15 km (positions rounded to ~100 m) |
| POST | `/api/bookings` | customer | `{vehicleType, pickup, dropoff, helpers, notes, scheduledAt}`; fare is set by the server |
| GET | `/api/bookings/active` | signed in | Current booking or `null` |
| GET | `/api/bookings/history` | signed in | Last 50 bookings |
| GET | `/api/bookings/:id` | customer or assigned driver | One booking with its status history |
| POST | `/api/bookings/:id/cancel` | customer (before loading) or assigned driver (before loading) | Cancel |
| POST | `/api/bookings/:id/rate` | customer | `{rating: 1-5, comment}` after delivery |
| POST | `/api/driver/online` | verified driver | `{online: true/false}`; 403 while pending or suspended |
| POST | `/api/driver/location` | driver | `{lat, lng}`; forwarded live to the customer of the current job |
| GET | `/api/driver/requests` | driver | Open jobs for the driver's vehicle type, nearest first |
| POST | `/api/bookings/:id/accept` | verified driver | Accept; only the first driver succeeds |
| POST | `/api/bookings/:id/status` | assigned driver | `{status}`: arrived → loading → in_transit → delivered |
| GET | `/api/events` | signed in (cookie or bearer token) | Server-Sent Events: `booking`, `driver_location`, `requests_changed`, and `account` for drivers when the office changes their status |
| GET | `/api/push/key` | anyone | Public VAPID key for `pushManager.subscribe` |
| POST | `/api/push/subscribe` | signed in | The browser's `PushSubscription` JSON; only browser push services are accepted |
| POST | `/api/push/unsubscribe` | signed in | `{endpoint}` |
| GET | `/api/admin/overview` | operator | Bookings by status, delivered fares, customers and drivers, for today and the last 7 days |
| GET | `/api/admin/drivers?status=` | operator | Drivers with phone, CNIC, licence, trips and rating; pending first |
| POST | `/api/admin/drivers/:id/verify` | operator | Verify a pending driver or reinstate a suspended one; `{note?}` |
| POST | `/api/admin/drivers/:id/suspend` | operator | `{note}` (required); takes the driver offline. Refused while the driver is on a trip |
| GET | `/api/admin/bookings?status=&limit=` | operator | Recent bookings with customer, driver and status history (limit 1-500, default 100) |
| POST | `/api/admin/bookings/:id/cancel` | operator | `{reason}` (required); can stop a booking at any step before delivery |

A place is `{lat, lng, address}`. Phone numbers are Pakistani mobiles (`0300 1234567`, `+92 300 1234567`) and are stored as `+923001234567`.

There are three roles: `customer`, `driver` and `operator` (the TransGoods office). Operators cannot sign up through the API; create one with `npm run create-operator`.

A CNIC is 13 digits and is stored as `33100-1234567-1`.
