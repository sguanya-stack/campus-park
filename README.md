# CampusPark

CampusPark is a full-stack parking reservation platform built around the Seattle South Lake Union urban campus ecosystem. It is designed as an O2O parking experience: users discover nearby garages online, reserve a spot, navigate to the physical location, check in with a paper ticket, and complete settlement when exiting.

This project is built with Vanilla JS on the frontend and a Node.js + Prisma + PostgreSQL backend, and is deployed on Render.

## Highlights

- User-first parking discovery flow with a split-screen search layout
- Separate user, reservations, login, and admin experiences
- Live parking inventory with search, zone filters, and EV-only filtering
- Reservation lifecycle with real-world status transitions: `PENDING -> ACTIVE -> COMPLETED`
- Ticket digitization via 6-digit paper ticket check-in
- Checkout settlement with parking duration and final amount
- Admin-facing operations view for inventory and activity
- Traffic simulation with `node-cron` to make demo inventory feel realistic
- PWA shell with `manifest.json` and `service-worker.js`

## Product Flow

### Normal user

1. Open the discover page
2. Browse parking results on the left and map on the right
3. Filter by zone, arrival time, duration, and EV availability
4. Reserve a spot
5. Navigate to the garage
6. Check in with the physical ticket code
7. View reservations in `My Reservations`
8. Check out and settle when leaving

### Admin

Admins sign in separately and can access an admin console with inventory and operational stats without cluttering the normal user flow.

## Tech Stack

- Frontend: HTML, CSS, Vanilla JavaScript
- Backend: Node.js HTTP server
- ORM: Prisma
- Database: PostgreSQL
- Scheduling: `node-cron`
- Deployment: Render
- Maps: Leaflet with OpenStreetMap tiles

## Project Structure

- [index.html](index.html): app shell, route views, dialogs, and templates
- [styles.css](styles.css): UI system, responsive layout, glassmorphism styling
- [app.js](app.js): frontend state, routing, rendering, booking flows, map logic
- [server.js](server.js): API routes, auth, reservations, traffic simulation, static serving
- [prisma/schema.prisma](prisma/schema.prisma): database schema
- [prisma/seed.js](prisma/seed.js): seed script for parking data
- [manifest.json](manifest.json): PWA metadata
- [service-worker.js](service-worker.js): PWA service worker
- [parking_data.csv](parking_data.csv): source data for the parking seed script
- [scripts/](scripts): helper scripts (port cleanup, user seeding, concurrency tests)
- [components/](components): separate Vite + React workspace for map experiments; **not needed to run the app**

## Main Features

### 1. Parking discovery

- Search by landmark or address
- Filter by zone
- Choose arrival time and duration
- Toggle EV-only results
- Compare availability and price directly in result cards

### 2. Reservations

- Create a reservation for a parking spot
- Validate reservation conflicts
- View current and past reservations
- Cancel bookings
- Export reservation data

### 3. Ticket digitization

Users can convert a physical paper garage ticket into a digital state transition:

- `POST /api/check-in`
- Accepts a 6-digit ticket code
- Moves reservation status from `PENDING` to `ACTIVE`
- Stores `ticketCode`
- Records `checkInTime`

### 4. Checkout settlement

- `POST /api/check-out`
- Validates active booking
- Calculates final amount
- Records `checkOutTime`
- Moves reservation status to `COMPLETED`

### 5. Traffic simulation

The app includes a cron-driven occupancy simulator so demo inventory does not look static.

- Runs every 15 minutes
- Uses Seattle local time
- Simulates rush-hour pressure
- Applies jitter for more organic availability changes
- Caps occupancy for demo-friendly availability

### 6. Navigation and O2O handoff

- Google Maps directions deep-linking from the selected parking spot
- Intended to bridge online discovery to offline arrival

### 7. PWA support

- Installable app shell
- Manifest and service worker support
- Mobile home-screen installation flow

## Routes

- `/` - Discover parking
- `/login` - Sign in / sign up
- `/reservations` - My reservations
- `/admin` - Admin console

## Core API Endpoints

### Auth

- `POST /api/auth/login`
- `POST /api/auth/register`
- `POST /api/auth/logout`
- `GET /api/session`

### Parking

- `GET /api/spots`
- `GET /api/recommend`
- `POST /api/spots`
- `PATCH /api/spots/:id/toggle`

### Reservations

- `GET /api/bookings/me`
- `GET /api/bookings/me/export`
- `POST /api/bookings`
- `DELETE /api/bookings/:id`
- `POST /api/check-in`
- `POST /api/check-out`

### Stats

- `GET /api/stats`

## Reservation Status Model

The Prisma schema includes:

- `PENDING`
- `ACTIVE`
- `COMPLETED`
- `CONFIRMED`
- `CANCELLED`
- `EXPIRED`

`Reservation` also stores:

- `ticketCode`
- `checkInTime`
- `checkOutTime`
- `finalAmount`

## Local Setup

### Prerequisites

- Node.js 18 or newer (developed and tested on Node 24; Prisma 5 requires 16.13+)
- PostgreSQL 14 or newer (tested on 16), running locally or hosted
- Internet access in the browser: Leaflet plugins, Chart.js and map tiles load from CDNs

### 1. Install dependencies

```bash
npm install
```

This also runs `prisma generate` (the `postinstall` hook).

### 2. Create a database and configure the environment

```bash
createdb campuspark
cp .env.example .env
```

Then edit `.env` so `DATABASE_URL` points at your database, for example
`postgresql://postgres:postgres@localhost:5432/campuspark`. Any hosted PostgreSQL
(Supabase, Render, Neon) works too; use its connection string instead.

### 3. Create the tables

```bash
npm run prisma:push
```

### 4. Load the parking data

```bash
npm run prisma:seed
```

### 5. Start the app

```bash
npm start
```

Then open <http://localhost:3000>. Sign in as the default admin (see below) or register a
new user. Set `PORT` to use a different port.

## Dependencies

All dependencies are declared in [package.json](package.json) and pinned by
[package-lock.json](package-lock.json).

| Package | Version | Used for |
|---|---|---|
| `@prisma/client`, `prisma` | ^5.22.0 | ORM, schema push, seeding |
| `dotenv` | ^16.4.7 | loads `.env` |
| `node-cron` | ^4.2.1 | traffic simulation and reservation expiry jobs |
| `leaflet` | ^1.9.4 | map (served from `node_modules`) |
| `concurrently`, `http-server`, `nodemon` | ^9.2.0, ^14.2.0, ^3.1.10 | development only (`npm run dev`) |
| `csv-parser`, `fs-extra`, `react-leaflet` | ^3.2.0, ^11.3.4, ^5.0.0 | declared but not imported by any root source file (the seed script parses the CSV itself) |

Loaded from CDNs by `index.html`: `leaflet.heat`, `leaflet.markercluster`, `chart.js@4`.
The HTTP server itself uses only Node's built-in modules (`http`, `fs`, `crypto`, ...).
The `components/` workspace has its own [package.json](components/package.json) and is not needed to run the app.

## Maps

The discover page renders a Leaflet map on OpenStreetMap tiles. No API key is required.
(`index.html` still contains an empty `google-maps-api-key` meta tag left over from an
earlier Google Maps prototype; nothing reads it.)

## Deployment Notes

This project is intended for Render deployment.

Recommended production checklist:

- Set `DATABASE_URL`
- Run Prisma generate during build
- Ensure schema is pushed before using new reservation fields
- Add PWA icons:
  - `icon-192.png`
  - `icon-512.png`

## Default Admin Account

- Username: `admin`
- Password: `admin123`

## Oversell Test

The reservation endpoint must never sell the same spot twice, even when many users book the
last spot at the same instant. `createReservation` in [server.js](server.js) enforces this
with one conditional `UPDATE` (`availableSpots > 0`) and the reservation insert in the same
database transaction.

[scripts/test-oversell.js](scripts/test-oversell.js) checks it end to end. It creates a
throwaway spot and 20 throwaway users, then repeats 10 rounds of: reset the spot to 1
available, fire 20 simultaneous `POST /api/bookings` requests, and verify that exactly 1
succeeded, `availableSpots >= 0`, exactly 1 reservation row exists, and stock matches
bookings. It deletes everything it created when it finishes.

```bash
npm start                      # terminal 1; wait about 10 seconds after it starts
npm run test:oversell          # terminal 2
```

The script refuses to run against a non-local database unless `ALLOW_REMOTE_DB=1` is set.
It only runs between traffic-simulation ticks (which rewrite `availableSpots` every 5
minutes), so a run can pause for up to about 50 seconds.

To confirm the test can actually detect a race, `node scripts/test-oversell.js --control`
runs the same burst against a deliberately racy read-then-decrement and should report
oversells.

Results on a local PostgreSQL 16 (single Node process, 20 concurrent HTTP clients):

| Target | Rounds passed |
|---|---|
| Real `/api/bookings` | 10/10 |
| Control: racy read-then-decrement | oversold in 9/10 rounds (up to 17 bookings for one spot) |
| Mutant: `availableSpots > 0` removed from `server.js` | 0/10 (20 bookings for one spot) |

Not covered: the 5-minute traffic simulation overwrites `availableSpots` directly and can
race with a booking, and one user submitting twice at once is guarded by a check that has no
unique constraint behind it.

`npm run test:concurrency` runs an older two-user script that re-implements the booking
logic instead of calling the server, so it does not exercise the real endpoint.

## Portfolio Positioning

CampusPark is intentionally scoped as a practical urban-campus parking product rather than a generic dashboard. The focus is on:

- decision-first user experience
- O2O service flow
- operational realism
- deployable full-stack architecture

## Future Improvements

- Add stronger admin analytics and trend charts
- Add better mobile bottom-sheet interactions
- Replace geocoding-on-render with stored coordinates in the database
- Add usage telemetry and search analytics
