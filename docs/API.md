# API

All endpoints are JSON. Signed-in calls send `Authorization: Bearer <token>`.

| Method | Path | Who | What |
|---|---|---|---|
| GET | `/api/health` | anyone | Server status and version |
| GET | `/api/config` | anyone | Vehicle types, tariffs, helper fee |
| POST | `/api/auth/register` | anyone | `{role, name, phone, password, vehicleType?, plate?}` → `{token, user}` |
| POST | `/api/auth/login` | anyone | `{phone, password}` → `{token, user}` (10 tries per 15 minutes) |
| POST | `/api/auth/logout` | signed in | Ends the session |
| GET | `/api/me` | signed in | Profile; drivers also get trips, earnings and rating |
| POST | `/api/quote` | signed in | `{pickup, dropoff, helpers, scheduledAt?}` → fares for all vehicles |
| GET | `/api/drivers/nearby?lat&lng&vehicle` | customer | Free online drivers within 15 km (positions rounded to ~100 m) |
| POST | `/api/bookings` | customer | `{vehicleType, pickup, dropoff, helpers, notes, scheduledAt}`; fare is set by the server |
| GET | `/api/bookings/active` | signed in | Current booking or `null` |
| GET | `/api/bookings/history` | signed in | Last 50 bookings |
| GET | `/api/bookings/:id` | customer or assigned driver | One booking with its status history |
| POST | `/api/bookings/:id/cancel` | customer (before loading) or assigned driver (before loading) | Cancel |
| POST | `/api/bookings/:id/rate` | customer | `{rating: 1-5, comment}` after delivery |
| POST | `/api/driver/online` | driver | `{online: true/false}` |
| POST | `/api/driver/location` | driver | `{lat, lng}`; forwarded live to the customer of the current job |
| GET | `/api/driver/requests` | driver | Open jobs for the driver's vehicle type, nearest first |
| POST | `/api/bookings/:id/accept` | driver | Accept; only the first driver succeeds |
| POST | `/api/bookings/:id/status` | assigned driver | `{status}`: arrived → loading → in_transit → delivered |
| GET | `/api/events?token=` | signed in | Server-Sent Events: `booking`, `driver_location`, `requests_changed` |

A place is `{lat, lng, address}`. Phone numbers are Pakistani mobiles (`0300 1234567`, `+92 300 1234567`) and are stored as `+923001234567`.
