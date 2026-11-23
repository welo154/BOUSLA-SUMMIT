import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { Client } from "pg";

/**
 * Creates a fresh `bousla_test` database, applies the Supabase shim and every
 * migration in order. Requires a local PostgreSQL (see README → Testing).
 */
export default async function setup(): Promise<void> {
  const target = new URL(process.env.TEST_DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/bousla_test");
  const dbName = target.pathname.slice(1);
  const adminUrl = new URL(target);
  adminUrl.pathname = "/postgres";

  const admin = new Client({ connectionString: adminUrl.toString() });
  await admin.connect();
  await admin.query(`drop database if exists "${dbName}" with (force)`);
  await admin.query(`create database "${dbName}"`);
  await admin.end();

  const db = new Client({ connectionString: target.toString() });
  await db.connect();
  const root = process.cwd();
  await db.query(readFileSync(path.join(root, "tests/db/supabase-shim.sql"), "utf8"));
  const dir = path.join(root, "supabase/migrations");
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    await db.query(readFileSync(path.join(dir, file), "utf8"));
  }
  await db.end();
}
