// Database capacity test: builds a throwaway copy of the schema (shim +
// every migration) and hammers the hot Postgres functions with concurrent
// clients, the way the Vercel functions call them through PostgREST.
//
//   node tests/load/db-capacity.mjs            (needs local PostgreSQL)
//   LOAD_DB_URL=postgres://... node tests/load/db-capacity.mjs
//
// Never point this at production: it drops and recreates its database.
import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import pg from "pg";

const url = new URL(process.env.LOAD_DB_URL ?? "postgres://postgres:postgres@localhost:5432/bousla_load");
const root = process.cwd();

async function freshDb() {
  const adminUrl = new URL(url);
  adminUrl.pathname = "/postgres";
  const a = new pg.Client({ connectionString: adminUrl.toString() });
  await a.connect();
  await a.query(`drop database if exists "${url.pathname.slice(1)}" with (force)`);
  await a.query(`create database "${url.pathname.slice(1)}"`);
  await a.end();
  const c = new pg.Client({ connectionString: url.toString() });
  await c.connect();
  await c.query(readFileSync(path.join(root, "tests/db/supabase-shim.sql"), "utf8"));
  const dir = path.join(root, "supabase/migrations");
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) await c.query(readFileSync(path.join(dir, f), "utf8"));
  await c.end();
}

const ALPHA = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const ref = () => `BSL-${[...randomBytes(4)].map((b) => ALPHA[b % 32]).join("")}-${[...randomBytes(4)].map((b) => ALPHA[b % 32]).join("")}`;

function pct(arr, p) {
  const s = [...arr].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] ?? 0;
}

async function run(pool, total, concurrency, fn) {
  const lat = [];
  const outcomes = {};
  let next = 0;
  const t0 = performance.now();
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (next < total) {
        const i = next++;
        const s = performance.now();
        let o;
        try {
          o = await fn(i);
        } catch (e) {
          o = `error:${e.code ?? e.message}`;
        }
        lat.push(performance.now() - s);
        outcomes[o] = (outcomes[o] ?? 0) + 1;
      }
    }),
  );
  const secs = (performance.now() - t0) / 1000;
  return { total, concurrency, perSec: Math.round(total / secs), p50: Math.round(pct(lat, 50)), p95: Math.round(pct(lat, 95)), p99: Math.round(pct(lat, 99)), outcomes };
}

// One PostgREST-style call: a transaction as service_role.
async function svc(pool, sql, params) {
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query("set local role service_role");
    const { rows } = await c.query(sql, params);
    await c.query("commit");
    return rows[0]?.r;
  } catch (e) {
    await c.query("rollback").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

async function setup(pool, { capacity, pointLimit }) {
  const ev = async (kind, cap) =>
    (await pool.query(
      `insert into public.events (slug, title_en, title_ar, capacity, registration_open, kind, allowed_school_years)
       values ($1, 'Load', 'تحميل', $2, true, $3, $4) returning id`,
      [`load-${kind}-${randomBytes(3).toString("hex")}`, cap, kind, kind === "workshop" ? ["grade_10", "grade_11", "grade_12"] : null],
    )).rows[0].id;
  const summit = await ev("summit", capacity);
  const workshop = await ev("workshop", capacity);
  const points = [];
  for (let i = 0; i < 8; i++)
    points.push((await pool.query("insert into public.transport_points (event_id, name_en, name_ar, seat_limit) values ($1, $2, 'نقطة', $3) returning id", [summit, `P${i}`, pointLimit])).rows[0].id);
  const wpoints = [];
  for (let i = 0; i < 8; i++)
    wpoints.push((await pool.query("insert into public.transport_points (event_id, name_en, name_ar, seat_limit) values ($1, $2, 'نقطة', $3) returning id", [workshop, `W${i}`, pointLimit])).rows[0].id);
  const faculties = [];
  for (let i = 0; i < 7; i++)
    faculties.push((await pool.query("insert into public.faculties (event_id, name_en, name_ar) values ($1, $2, 'كلية') returning id", [workshop, `Faculty ${i}`])).rows[0].id);
  return { summit, workshop, points, wpoints, faculties };
}

async function users(pool, n) {
  const { rows } = await pool.query(
    "insert into auth.users (email) select 'load-' || gen_random_uuid() || '@example.test' from generate_series(1, $1) returning id, email",
    [n],
  );
  return rows;
}

const BOOK = `select public.book_tickets($1, $2, $3, $4, $5, $6, 'Load Student', 'Load School', 'grade_11', 'igcse', 'cairo', null,
  'en', false, true, $7, $8, $9, $10, $11, $12, $13, 'v1.ciphertext') as r`;

function bookArgs(u, ev, i) {
  const both = i % 3 === 0;
  const bus = i % 2 === 0;
  return [u.id, u.email, ev.summit, ev.workshop, true, both, bus, bus ? ev.points[i % 8] : null, both ? bus : null, both && bus ? ev.wpoints[i % 8] : null, both ? ev.faculties[i % 7] : null, ref(), randomBytes(32)];
}

async function main() {
  console.log("Building a fresh load-test database…");
  await freshDb();
  const results = {};
  for (const conc of [10, 30, 60]) {
    const pool = new pg.Pool({ connectionString: url.toString(), max: conc });
    const ev = await setup(pool, { capacity: 100000, pointLimit: null });
    const u = await users(pool, 2000);
    const r = await run(pool, u.length, conc, async (i) => (await svc(pool, BOOK, bookArgs(u[i], ev, i))).outcome);
    results[`book_tickets x${conc}`] = r;
    console.log(`book_tickets, ${conc} at once:`, r);
    await pool.end();
  }

  // Sold-out race: 1,000 people for 300 seats, 60 at once.
  {
    const pool = new pg.Pool({ connectionString: url.toString(), max: 60 });
    const ev = await setup(pool, { capacity: 300, pointLimit: 40 });
    const u = await users(pool, 1000);
    const r = await run(pool, u.length, 60, async (i) => (await svc(pool, BOOK, bookArgs(u[i], ev, i))).outcome);
    const seats = (await pool.query("select count(*)::int n from public.tickets where event_id = $1 and status in ('active','checked_in','pending_payment')", [ev.summit])).rows[0].n;
    const maxPoint = (await pool.query("select max(n)::int m from (select count(*) n from public.registrations r join public.tickets t on t.registration_id = r.id where r.event_id = $1 and r.needs_transport and t.status in ('active','checked_in','pending_payment') group by r.transport_point_id) x", [ev.summit])).rows[0].m;
    results["sold-out race"] = { ...r, seatsTaken: seats, capacity: 300, busiestPickupPoint: maxPoint, pointLimit: 40 };
    console.log("Sold-out race:", results["sold-out race"]);
    await pool.end();
  }

  // Same person double-submitting 20 times at once.
  {
    const pool = new pg.Pool({ connectionString: url.toString(), max: 20 });
    const ev = await setup(pool, { capacity: 1000, pointLimit: null });
    const [u] = await users(pool, 1);
    const r = await run(pool, 20, 20, async (i) => (await svc(pool, BOOK, bookArgs(u, ev, 1 + i * 2 - (i % 2)))).outcome);
    const n = (await pool.query("select count(*)::int n from public.orders where user_id = $1", [u.id])).rows[0].n;
    results["double submit"] = { ...r, ordersCreated: n };
    console.log("Double submit:", results["double submit"]);
    await pool.end();
  }

  // Event day: approve check-in. 5,000 paid tickets, then 10 / 25 scanners.
  {
    const pool = new pg.Pool({ connectionString: url.toString(), max: 25 });
    const ev = await setup(pool, { capacity: 100000, pointLimit: null });
    await pool.query("update public.ticket_packages set price_egp = 0");
    const u = await users(pool, 5000);
    const hashes = [];
    await run(pool, u.length, 40, async (i) => {
      const a = bookArgs(u[i], ev, 1);
      a[5] = false; a[8] = null; a[9] = null; a[10] = null; a[6] = false; a[7] = null;
      hashes[i] = a[12];
      return (await svc(pool, BOOK, a)).outcome;
    });
    const staff = (await pool.query("insert into auth.users (email) values ('staff@example.test') returning id")).rows[0].id;
    await pool.query("insert into public.user_roles (user_id, role) values ($1, 'staff')", [staff]);
    for (const conc of [10, 25]) {
      const offset = conc === 10 ? 0 : 2500;
      const r = await run(pool, 2500, conc, async (i) => {
        await svc(pool, "select public.lookup_ticket($1, $2, $3, null) as r", [staff, ev.summit, hashes[offset + i]]);
        return (await svc(pool, "select public.approve_check_in($1, $2, $3, null, 'qr') as r", [staff, ev.summit, hashes[offset + i]])).outcome;
      });
      results[`scan+approve x${conc}`] = r;
      console.log(`Scan + approve, ${conc} scanners:`, r);
    }
    const t = performance.now();
    await svc(pool, "select public.event_stats($1) as r", [ev.summit]);
    results["event_stats at 5k tickets (ms)"] = Math.round(performance.now() - t);
    await pool.end();
  }

  // Rate limiter: one hot key (whole site behind one school Wi-Fi IP), 60 at once.
  {
    const pool = new pg.Pool({ connectionString: url.toString(), max: 60 });
    const r = await run(pool, 3000, 60, async () => ((await svc(pool, "select public.rate_limit_hit('registerIp:hot', 3600, 60) as r", [])).allowed ? "allowed" : "blocked"));
    results["rate limit, one key"] = r;
    console.log("Rate limiter, one hot key:", r);
    await pool.end();
  }

  // Bus tracker pings: 20 buses, one ping every 10 s each is 2/s; test far above.
  {
    const pool = new pg.Pool({ connectionString: url.toString(), max: 20 });
    const ev = await setup(pool, { capacity: 100, pointLimit: null });
    const tokens = [];
    for (let i = 0; i < 20; i++) {
      const h = randomBytes(32);
      tokens.push(h);
      await pool.query("insert into public.buses (event_id, name, tracker_token_hash) values ($1, $2, $3)", [ev.summit, `Bus ${i}`, h]).catch(async (e) => {
        throw new Error(`bus insert: ${e.message}`);
      });
    }
    const r = await run(pool, 4000, 20, async (i) =>
      (await svc(pool, "select public.bus_report_location_by_token($1, 30.0, 31.7, 10, 0, 5, 80, null) as r", [tokens[i % 20]])).outcome,
    );
    results["bus pings x20"] = r;
    console.log("Bus pings:", r);
    await pool.end();
  }
  console.log(JSON.stringify(results, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
