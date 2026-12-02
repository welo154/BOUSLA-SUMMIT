#!/usr/bin/env node
/**
 * Checks the Supabase settings in .env.local against your project.
 *   npm run env:check
 * Never prints key values — only whether each one is accepted.
 */
const clean = (v) => (v ?? "").trim().replace(/^(['"])(.*)\1$/, "$2").trim();
const url = clean(process.env.NEXT_PUBLIC_SUPABASE_URL).replace(/\/$/, "");
const pub = clean(process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
const secret = clean(process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY);

const ok = (m) => console.log(`  OK    ${m}`);
const bad = (m) => console.log(`  FAIL  ${m}`);
let failures = 0;
const fail = (m) => {
  failures++;
  bad(m);
};

const describeKey = (k) => {
  if (!k) return "missing";
  if (/\s/.test(k)) return `${k.length} chars, CONTAINS SPACES/LINE BREAKS`;
  const kind = k.startsWith("sb_publishable_")
    ? "sb_publishable_ key"
    : k.startsWith("sb_secret_")
      ? "sb_secret_ key"
      : k.startsWith("eyJ")
        ? "legacy JWT key"
        : "UNRECOGNISED format";
  return `${kind}, ${k.length} chars`;
};

/** Legacy JWT keys carry a project ref; warn if it doesn't match the URL. */
const jwtRef = (k) => {
  try {
    return JSON.parse(Buffer.from(k.split(".")[1], "base64url").toString()).ref ?? null;
  } catch {
    return null;
  }
};

console.log("\nBousla — Supabase configuration check\n");
{
  const { existsSync, readFileSync } = await import("node:fs");
  if (existsSync(".env.local.txt")) fail("A file named .env.local.txt exists — Next.js ignores it. Merge it into .env.local and delete it.");
  if (existsSync(".env.local")) {
    const text = readFileSync(".env.local", "utf8");
    for (const name of ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "SUPABASE_SECRET_KEY", "TICKET_ENCRYPTION_KEY", "APP_HMAC_SECRET", "CRON_SECRET"]) {
      const n = (text.match(new RegExp(`^\\s*${name}\\s*=`, "gm")) ?? []).length;
      if (n > 1) fail(`${name} is defined ${n} times in .env.local — keep only one line`);
    }
    if (/<generate>|<paste/i.test(text)) fail("A placeholder like <generate> or <paste ...> is still in .env.local");
  }
  const isKey32 = (v) => /^[A-Za-z0-9+/]+={0,2}$/.test(v) && Buffer.from(v, "base64").length === 32;
  for (const name of ["TICKET_ENCRYPTION_KEY", "APP_HMAC_SECRET"]) {
    const v = clean(process.env[name]);
    if (isKey32(v)) ok(`${name} valid`);
    else fail(`${name} ${v ? `invalid (${v.length} chars; needs 44-char base64)` : "missing"} — run: npm run env:secrets -- --write`);
  }
  const cron = clean(process.env.CRON_SECRET);
  if (cron.length >= 24) ok("CRON_SECRET set");
  else fail("CRON_SECRET missing or shorter than 24 characters — run: npm run env:secrets -- --write");
}
const ref = /^https:\/\/([a-z0-9]+)\.supabase\.co$/.exec(url)?.[1];
if (!url) fail("NEXT_PUBLIC_SUPABASE_URL is missing");
else if (!ref) fail(`NEXT_PUBLIC_SUPABASE_URL should look like https://<project-ref>.supabase.co (got ${url})`);
else ok(`Project URL (project ref: ${ref})`);

console.log(`        Publishable key: ${describeKey(pub)}`);
console.log(`        Secret key:      ${describeKey(secret)}`);
if (pub && secret && pub === secret) fail("Publishable and secret keys are identical — paste the secret key into SUPABASE_SECRET_KEY");
if (secret.startsWith("sb_publishable_")) fail("SUPABASE_SECRET_KEY holds a publishable key — it must be the sb_secret_... key");
if (pub.startsWith("sb_secret_")) fail("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY holds a SECRET key — never expose it; use the sb_publishable_... key");
for (const [name, k] of [["publishable", pub], ["secret", secret]]) {
  const r = k.startsWith("eyJ") ? jwtRef(k) : null;
  if (r && ref && r !== ref) fail(`The ${name} key belongs to a different project (${r}), not ${ref}`);
}

async function probe(label, key, path) {
  try {
    const res = await fetch(`${url}${path}`, {
      headers: key.startsWith("eyJ") ? { apikey: key, Authorization: `Bearer ${key}` } : { apikey: key },
      signal: AbortSignal.timeout(15000),
    });
    const text = await res.text();
    return { status: res.status, text };
  } catch (err) {
    return { status: 0, text: err instanceof Error ? err.message : String(err), label };
  }
}

if (url && ref) {
  if (pub) {
    const r = await probe("publishable", pub, "/auth/v1/settings");
    if (r.status === 200) ok("Publishable key accepted");
    else if (r.status === 0) fail(`Could not reach Supabase (${r.text}) — check your internet connection`);
    else fail(`Publishable key rejected (HTTP ${r.status}: ${r.text.slice(0, 120)})`);
  }
  if (secret) {
    const r = await probe("secret", secret, "/rest/v1/events?select=slug,capacity,registration_open");
    if (r.status === 200) {
      ok("Secret key accepted");
      const rows = JSON.parse(r.text);
      if (rows.length) ok(`Database set up — event(s): ${rows.map((e) => `${e.slug} (capacity ${e.capacity}, registration ${e.registration_open ? "open" : "closed"})`).join(", ")}`);
      else fail("Database reachable but no event row — re-run supabase/setup.sql");
    } else if (r.status === 401 || /invalid api key/i.test(r.text)) {
      fail("Secret key REJECTED by Supabase (Invalid API key). See fixes below.");
    } else if (r.status === 404 || /PGRST205|does not exist|schema cache/i.test(r.text)) {
      ok("Secret key accepted");
      fail("Tables not found — run supabase/setup.sql in the Supabase SQL Editor");
    } else if (r.status === 0) {
      fail(`Could not reach Supabase (${r.text})`);
    } else {
      fail(`Unexpected response (HTTP ${r.status}: ${r.text.slice(0, 160)})`);
    }
  }
}

if (failures) {
  console.log(`
How to fix an "Invalid API key":
  1. Supabase Dashboard → Project Settings → API Keys (make sure it's THIS project: ${ref ?? "?"}).
  2. Under "Secret keys", click the copy icon next to the key (the masked text on screen is not the full key).
     If you rotated or deleted the key, create a new one and copy that.
  3. Paste it as one line:  SUPABASE_SECRET_KEY=sb_secret_...   (no quotes, no spaces)
  4. Alternatively use the legacy keys tab: service_role key → SUPABASE_SECRET_KEY,
     anon key → NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY.
  5. Save .env.local, restart \`npm run dev\`, and run \`npm run env:check\` again.
`);
  process.exit(1);
}
console.log("\nAll good. Restart `npm run dev` if it was running.\n");
