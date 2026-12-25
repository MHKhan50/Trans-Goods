# Road distances with OSRM

TransGoods prices a trip by its distance. Without a routing server it uses the straight-line distance times 1.3
(a common detour factor for city roads). With [OSRM](https://project-osrm.org/) (Open Source Routing Machine) it
uses the real distance along OpenStreetMap roads, and the map shows the route.

The public demo server (`https://router.project-osrm.org`) is for light testing only and has no service guarantee,
so a live deployment should run its own OSRM. The Pakistan road network fits on a small server
(about 2 GB of memory to prepare, less to serve).

## 1. Prepare the Pakistan road data (once, and again when you want newer roads)

```bash
mkdir -p osrm && cd osrm
wget https://download.geofabrik.de/asia/pakistan-latest.osm.pbf
IMG=ghcr.io/project-osrm/osrm-backend
docker run --rm -t -v "$PWD:/data" $IMG osrm-extract -p /opt/car.lua /data/pakistan-latest.osm.pbf
docker run --rm -t -v "$PWD:/data" $IMG osrm-partition /data/pakistan-latest.osrm
docker run --rm -t -v "$PWD:/data" $IMG osrm-customize /data/pakistan-latest.osrm
cd ..
```

## 2. Start it with the app

```bash
echo "OSRM_URL=http://osrm:5000" >> .env
docker compose --profile routing up -d
```

The `osrm` service in `compose.yaml` serves `osrm/pakistan-latest.osrm` on the internal network only.

## How the app uses it

- One request per quote (`/route/v1/driving/...`), cached for 30 minutes, so a quote and the booking made from it
  get the same route and the same fare.
- OSRM's travel time is for cars; it is multiplied by 1.3 for loaded goods vehicles.
- If OSRM does not answer within 2.5 seconds (`OSRM_TIMEOUT_MS`), has no route, or is down, the quote falls back to
  the straight-line estimate and says "estimated" next to the distance. Bookings never fail because of routing.
- Fares are worked out on the server only; the app never sends a distance or a price.

OpenStreetMap data © OpenStreetMap contributors, available under the Open Database Licence.
