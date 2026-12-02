#!/usr/bin/env node
/**
 * Ticket keys + cron secret for .env.local.
 *
 *   npm run env:secrets             print fresh values to paste
 *   npm run env:secrets -- --write  write them into .env.local for you
 *
 * --write keeps any key that is ALREADY VALID (changing TICKET_ENCRYPTION_KEY
 * or APP_HMAC_SECRET after students have tickets breaks their QR codes) and
 * only replaces missing, placeholder or malformed values. Values are never
 * printed in --write mode.
 */
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const FILE = path.join(process.cwd(), ".env.local");
const clean = (v) => (v ?? "").trim().replace(/^(['"])(.*)\1$/, "$2").trim();
const isKey32 = (v) => /^[A-Za-z0-9+/]+={0,2}$/.test(v) && Buffer.from(v, "base64").length === 32;

const SPECS = {
  TICKET_ENCRYPTION_KEY: { valid: isKey32, make: () => randomBytes(32).toString("base64") },
  APP_HMAC_SECRET: { valid: isKey32, make: () => randomBytes(32).toString("base64") },
  CRON_SECRET: { valid: (v) => /^[A-Za-z0-9_\-+/=]{24,}$/.test(v), make: () => randomBytes(24).toString("hex") },
};

if (!process.argv.includes("--write")) {
  console.log("# Paste these lines into .env.local (replace any existing lines with the same names),");
  console.log("# or run:  npm run env:secrets -- --write");
  for (const [name, spec] of Object.entries(SPECS)) console.log(`${name}=${spec.make()}`);
  process.exit(0);
}

if (!existsSync(FILE)) {
  if (existsSync(`${FILE}.txt`)) {
    console.error("Found .env.local.txt but no .env.local — rename it first (remove the .txt), then run this again.");
  } else {
    console.error("No .env.local in this folder. Copy .env.example to .env.local, add your Supabase values, then run this again.");
  }
  process.exit(1);
}

const lines = readFileSync(FILE, "utf8").split(/\r?\n/);
const eol = readFileSync(FILE, "utf8").includes("\r\n") ? "\r\n" : "\n";
for (const [name, spec] of Object.entries(SPECS)) {
  const idx = lines.map((l, i) => (new RegExp(`^\\s*(export\\s+)?${name}\\s*=`).test(l) ? i : -1)).filter((i) => i >= 0);
  const current = idx.length ? clean(lines[idx[idx.length - 1]].split("=").slice(1).join("=")) : "";
  if (idx.length === 1 && spec.valid(current)) {
    console.log(`  kept     ${name} (already valid)`);
    continue;
  }
  const value = idx.length && spec.valid(current) ? current : spec.make();
  // Remove every existing definition (duplicates are a common mistake), then write one.
  for (const i of idx.reverse()) lines.splice(i, 1);
  while (lines.length && lines[lines.length - 1].trim() === "") lines.pop();
  lines.push(`${name}=${value}`);
  console.log(`  ${idx.length && spec.valid(current) ? "deduped " : "written "} ${name}`);
}
writeFileSync(FILE, `${lines.join(eol)}${eol}`);
console.log("\nDone. Restart `npm run dev` (Ctrl + C, then npm run dev) so it reads the new values.");
