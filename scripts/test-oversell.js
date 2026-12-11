#!/usr/bin/env node
/**
 * Oversell test: 20 users race for the last parking spot, repeated 10 rounds.
 *
 * Each round:
 *   1. Reset the test spot to availableSpots = 1 and delete its reservations.
 *   2. Fire 20 simultaneous POST /api/bookings requests, one per user.
 *   3. Check the database:
 *        - exactly 1 request succeeded (HTTP 201)
 *        - availableSpots >= 0
 *        - exactly 1 reservation row exists
 *        - availableSpots == 1 - reservations (stock matches bookings)
 *
 * Usage:
 *   npm start                          # in another terminal, wait ~10 s
 *   ALLOW_REMOTE_DB=1 npm run test:oversell
 *
 *   node scripts/test-oversell.js --control
 *     Negative control: runs the same burst against a deliberately racy
 *     read-then-decrement and expects to SEE an oversell. If it never does,
 *     the harness is not producing real overlap and a passing run means little.
 *
 * Env:
 *   BASE_URL         server to hit (default http://localhost:3000)
 *   ALLOW_REMOTE_DB  must be 1 when DATABASE_URL is not localhost
 *
 * The test never touches real spots. It creates one throwaway spot plus 20
 * throwaway users and deletes them at the end. Users get distinct
 * X-Forwarded-For values so the per-IP rate limit (20 req/min on
 * /api/bookings) does not turn rounds 2-10 into HTTP 429s.
 */

"use strict";
require("dotenv").config();
const http = require("http");
const crypto = require("crypto");
const { PrismaClient } = require("@prisma/client");

const BASE = new URL(process.env.BASE_URL || "http://localhost:3000");
const CONCURRENCY = 20;
const ROUNDS = 10;
const RUN_ID = Date.now().toString(36);
const CONTROL = process.argv.includes("--control");

const prisma = new PrismaClient();
const agent = new http.Agent({ maxSockets: Infinity });
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ── guards ───────────────────────────────────────────────────────────────────
// This script writes to whatever DATABASE_URL points at. Refuse a remote
// database unless the caller says so explicitly.
function assertSafeTarget() {
  let host = "unknown";
  try { host = new URL(process.env.DATABASE_URL).hostname; } catch { /* keep "unknown" */ }
  const isLocal = ["localhost", "127.0.0.1", "::1", "[::1]"].includes(host);
  if (!isLocal && process.env.ALLOW_REMOTE_DB !== "1") {
    console.error(`Refusing to run: DATABASE_URL points at a remote host (${host}).`);
    console.error("This test creates and deletes rows there. Re-run with ALLOW_REMOTE_DB=1 to confirm.");
    process.exit(2);
  }
  return host;
}

// applyTrafficSimulation() runs at every 5-minute mark and overwrites
// availableSpots on every active spot. A round that overlaps it would report
// an oversell the booking code did not cause, so only act in the quiet part
// of each 5-minute cycle (20 s after a mark until 30 s before the next).
async function waitForQuietWindow() {
  let announced = false;
  for (;;) {
    const now = new Date();
    const intoCycle = (now.getMinutes() % 5) * 60 + now.getSeconds();
    if (intoCycle >= 20 && intoCycle < 270) return;
    if (!announced) {
      console.log("  (waiting out the traffic-simulation tick...)");
      announced = true;
    }
    await sleep(1000);
  }
}

// ── http ─────────────────────────────────────────────────────────────────────
function post(path, body, token, ip) {
  return new Promise(resolve => {
    const payload = JSON.stringify(body);
    const req = http.request(
      {
        hostname: BASE.hostname,
        port: BASE.port,
        path,
        method: "POST",
        agent,
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(payload),
          Authorization: `Bearer ${token}`,
          "X-Forwarded-For": ip
        }
      },
      res => {
        let data = "";
        res.on("data", d => (data += d));
        res.on("end", () => {
          let parsed;
          try { parsed = JSON.parse(data); } catch { parsed = data; }
          resolve({ status: res.statusCode, body: parsed });
        });
      }
    );
    req.setTimeout(15000, () => req.destroy(new Error("timeout")));
    req.on("error", err => resolve({ status: 0, error: err.message }));
    req.end(payload);
  });
}

function serverIsUp() {
  return new Promise(resolve => {
    const req = http.get({ hostname: BASE.hostname, port: BASE.port, path: "/", agent }, res => {
      res.resume();
      resolve(true);
    });
    req.setTimeout(3000, () => req.destroy());
    req.on("error", () => resolve(false));
  });
}

// ── fixtures ─────────────────────────────────────────────────────────────────
async function createFixtures() {
  const spot = await prisma.parkingSpot.create({
    data: {
      name: `[oversell-test ${RUN_ID}]`,
      zone: "TEST",
      totalSpots: 1,
      availableSpots: 1,
      pricePerHour: 1,
      status: "active"
    }
  });

  const users = [];
  for (let i = 0; i < CONCURRENCY; i++) {
    const token = crypto.randomBytes(24).toString("hex");
    const user = await prisma.appUser.create({
      data: {
        name: `oversell_test_${RUN_ID}_${i}`,
        role: "student",
        passwordSalt: "n/a",
        passwordHash: "n/a",
        sessions: { create: { token } }
      }
    });
    users.push({ id: user.id, token });
  }
  return { spot, users };
}

async function resetSpot(spotId) {
  await prisma.reservation.deleteMany({ where: { spotId } });
  await prisma.parkingSpot.update({ where: { id: spotId }, data: { availableSpots: 1 } });
}

let fixtures = null;
async function cleanup() {
  if (!fixtures) return;
  const { spot, users } = fixtures;
  fixtures = null;
  try {
    await prisma.reservation.deleteMany({ where: { spotId: spot.id } });
    await prisma.parkingSpot.delete({ where: { id: spot.id } });
    await prisma.appUser.deleteMany({ where: { id: { in: users.map(u => u.id) } } }); // sessions cascade
  } catch (e) {
    console.error(`Cleanup failed: ${e.message}`);
    console.error(`Remove manually: ParkingSpot "${spot.name}" and AppUsers named oversell_test_${RUN_ID}_*`);
  }
}

// ── the burst ────────────────────────────────────────────────────────────────
// Each fire function returns one label per request:
//   "success" | "sold_out" (the expected rejection) | "unexpected: <why>"
async function fireHttp(round, spot, users) {
  const startTime = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const responses = await Promise.all(
    users.map((u, i) =>
      post(
        "/api/bookings",
        { spotId: spot.id, plate: "OVERSELL", phone: "2061234567", startTime, durationHours: 1 },
        u.token,
        `10.77.${round}.${i + 1}`
      )
    )
  );
  return responses.map(r => {
    if (r.status === 201) return "success";
    if (r.status === 409 && /just filled up/i.test(r.body?.error || "")) return "sold_out";
    return `unexpected: ${r.status === 0 ? r.error : `HTTP ${r.status} ${r.body?.error ?? ""}`.trim()}`;
  });
}

// Deliberately racy: reads availableSpots, then decrements unconditionally.
// This is the pattern the conditional UPDATE in server.js exists to avoid.
async function fireNaive(round, spot, users) {
  const startTime = new Date(Date.now() + 60 * 60 * 1000);
  const endTime = new Date(startTime.getTime() + 60 * 60 * 1000);
  return Promise.all(
    users.map(async u => {
      try {
        await prisma.$transaction(async tx => {
          const s = await tx.parkingSpot.findUnique({ where: { id: spot.id } });
          if (s.availableSpots <= 0) throw new Error("sold_out");
          await tx.parkingSpot.update({
            where: { id: spot.id },
            data: { availableSpots: { decrement: 1 } }
          });
          await tx.reservation.create({
            data: { userId: u.id, spotId: spot.id, startTime, endTime, status: "PENDING" }
          });
        });
        return "success";
      } catch (e) {
        return e.message === "sold_out" ? "sold_out" : `unexpected: ${e.message.split("\n").pop()}`;
      }
    })
  );
}

function evaluate({ successes, available, reservations }) {
  const problems = [];
  if (successes !== 1) problems.push(`successes=${successes} (want exactly 1)`);
  if (available < 0) problems.push(`available=${available} (want >= 0)`);
  if (reservations !== 1) problems.push(`reservations=${reservations} (want exactly 1)`);
  if (available !== 1 - reservations) {
    problems.push(`stock does not match bookings (available=${available}, reservations=${reservations})`);
  }
  const oversold = successes > 1 || available < 0 || reservations > 1;
  return { problems, oversold };
}

function tally(labels) {
  const counts = {};
  for (const l of labels) counts[l] = (counts[l] || 0) + 1;
  return counts;
}

// ── main ─────────────────────────────────────────────────────────────────────
async function main() {
  const dbHost = assertSafeTarget();
  console.log(`=== CampusPark ${CONTROL ? "Oversell CONTROL (racy code, expect failures)" : "Oversell Test"} ===`);
  console.log(`Database : ${dbHost}`);
  if (!CONTROL) {
    if (!(await serverIsUp())) {
      console.error(`\nServer not reachable at ${BASE.origin}. Start it with: npm start`);
      process.exit(2);
    }
    console.log(`Server   : ${BASE.origin}`);
  }
  console.log(`Plan     : ${ROUNDS} rounds x ${CONCURRENCY} simultaneous requests for 1 spot\n`);

  await waitForQuietWindow();
  fixtures = await createFixtures();
  const { spot, users } = fixtures;
  const fire = CONTROL ? fireNaive : fireHttp;

  const rounds = [];
  for (let round = 1; round <= ROUNDS; round++) {
    await waitForQuietWindow();
    await resetSpot(spot.id);

    const t0 = Date.now();
    const labels = await fire(round, spot, users);
    const elapsed = Date.now() - t0;

    const after = await prisma.parkingSpot.findUnique({ where: { id: spot.id } });
    const reservations = await prisma.reservation.count({ where: { spotId: spot.id } });
    const successes = labels.filter(l => l === "success").length;
    const failures = labels.length - successes;
    const verdict = evaluate({ successes, available: after.availableSpots, reservations });
    rounds.push({ ...verdict, labels });

    console.log(
      `Round ${String(round).padStart(2)}/${ROUNDS}  success=${successes}  fail=${failures}  ` +
      `available=${after.availableSpots}  reservations=${reservations}  (${elapsed} ms)  ` +
      (verdict.problems.length ? "FAIL" : "PASS")
    );
    const unexpected = labels.filter(l => l.startsWith("unexpected"));
    if (verdict.problems.length || unexpected.length) {
      for (const p of verdict.problems) console.log(`    ! ${p}`);
      for (const [label, n] of Object.entries(tally(labels))) {
        if (label !== "success") console.log(`    ${n} x ${label}`);
      }
    }
  }

  // ── summary ────────────────────────────────────────────────────────────────
  const passed = rounds.filter(r => r.problems.length === 0).length;
  const oversold = rounds.filter(r => r.oversold).length;
  console.log("\n=== Summary ===");
  if (CONTROL) {
    console.log(`Racy code oversold in ${oversold}/${ROUNDS} rounds.`);
    console.log(
      oversold > 0
        ? "Control OK: this harness produces real overlap and can detect an oversell."
        : "WARNING: the racy code never oversold, so this harness may not be producing real overlap.\n" +
          "A clean run of the real endpoint would then prove little."
    );
  } else {
    console.log(`${passed}/${ROUNDS} rounds passed.`);
    if (passed < ROUNDS) {
      console.log(`Oversell detected in ${oversold} round(s).`);
      console.log(`Other failures (rejections that were not "spot filled up"): ${ROUNDS - passed - oversold} round(s).`);
    }
  }

  await cleanup();
  await prisma.$disconnect();
  process.exit(CONTROL ? (oversold > 0 ? 0 : 1) : (passed === ROUNDS ? 0 : 1));
}

process.on("SIGINT", async () => {
  console.log("\nInterrupted, cleaning up...");
  await cleanup();
  await prisma.$disconnect();
  process.exit(130);
});

main().catch(async e => {
  console.error(e);
  await cleanup();
  await prisma.$disconnect();
  process.exit(1);
});
