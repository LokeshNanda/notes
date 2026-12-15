// Cloudflare Worker that stores reading progress, highlights and comments for the notes site in a D1 database.
// Setup steps are in the README ("Syncing progress and highlights across devices").
//
// It needs two things, both set in Cloudflare and never in this repo:
//   DB          a D1 database binding
//   SYNC_TOKEN  a secret; the same value is typed into the notes app on each device
//
// One request does everything: the app POSTs the changes it has not sent yet, the
// Worker keeps whichever change is newest for each field, and answers with the full
// current state. The table is created on first use.

const CORS = {
  "Access-Control-Allow-Origin": "*", // the token is the gate, not the origin
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
  "Access-Control-Max-Age": "86400",
};
const MAX_BODY = 1_000_000, MAX_ENTRIES = 5000, MAX_KEY = 512, MAX_VALUE = 20_000;
const CLOCK_SLACK = 5 * 60 * 1000;

let tableReady = false;

function reply(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

async function tokenMatches(given, expected) {
  const enc = new TextEncoder();
  const [a, b] = await Promise.all(
    [given, expected].map(s => crypto.subtle.digest("SHA-256", enc.encode(s))));
  return crypto.subtle.timingSafeEqual(a, b);
}

function clean(entries, now) {
  if (!Array.isArray(entries) || entries.length > MAX_ENTRIES) return null;
  const out = [];
  for (const e of entries) {
    if (!e || typeof e.s !== "string" || !e.s || e.s.length > MAX_KEY) return null;
    if (typeof e.f !== "string" || e.f.length > MAX_KEY) return null;
    if (e.k !== "a" && e.k !== "o" && e.k !== "r") return null;
    if (e.v !== null && (typeof e.v !== "string" || e.v.length > MAX_VALUE)) return null;
    if (!Number.isFinite(e.t) || e.t < 1) return null;
    // A device whose clock runs far ahead must not win every future conflict.
    out.push({ s: e.s, f: e.f, k: e.k, v: e.v, t: Math.min(Math.floor(e.t), now + CLOCK_SLACK) });
  }
  return out;
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    if (request.method !== "POST") {
      return new Response("Notes sync is running. Enter this address in the notes app.\n", { headers: CORS });
    }
    if (!env.DB || !env.SYNC_TOKEN) {
      return reply({ error: "Worker is missing the DB binding or the SYNC_TOKEN secret." }, 500);
    }
    const given = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    if (!(await tokenMatches(given, env.SYNC_TOKEN))) return reply({ error: "Wrong token." }, 401);

    const text = await request.text();
    if (text.length > MAX_BODY) return reply({ error: "Request too large." }, 413);
    let body;
    try { body = JSON.parse(text); } catch (e) { return reply({ error: "Body is not JSON." }, 400); }
    const now = Date.now();
    const entries = clean(body && body.entries, now);
    if (!entries) return reply({ error: "Malformed entries." }, 400);

    if (!tableReady) {
      await env.DB.prepare(
        "CREATE TABLE IF NOT EXISTS entries (" +
        "store TEXT NOT NULL, field TEXT NOT NULL, kind TEXT NOT NULL, value TEXT, t INTEGER NOT NULL, " +
        "PRIMARY KEY (store, field))").run();
      tableReady = true;
    }

    // Newest change wins, field by field. A null value records a deletion.
    const upsert = env.DB.prepare(
      "INSERT INTO entries (store, field, kind, value, t) VALUES (?1, ?2, ?3, ?4, ?5) " +
      "ON CONFLICT (store, field) DO UPDATE SET kind = excluded.kind, value = excluded.value, t = excluded.t " +
      "WHERE excluded.t > entries.t");
    for (let i = 0; i < entries.length; i += 50) {
      await env.DB.batch(entries.slice(i, i + 50).map(e => upsert.bind(e.s, e.f, e.k, e.v, e.t)));
    }

    const all = await env.DB.prepare(
      "SELECT store AS s, field AS f, kind AS k, value AS v, t FROM entries").all();
    return reply({ entries: all.results, now });
  },
};
