#!/usr/bin/env node
/**
 * Grants the admin role to an EXISTING account (they must have signed in once).
 * Usage:  node --env-file=.env.local scripts/bootstrap-admin.mjs admin@example.com
 * Uses the service-role key from the environment; prints no secrets.
 */
import { createClient } from "@supabase/supabase-js";

const email = (process.argv[2] ?? "").trim().toLowerCase();
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!email || !email.includes("@")) {
  console.error("Usage: node --env-file=.env.local scripts/bootstrap-admin.mjs <email>");
  process.exit(1);
}
if (!url || !key) {
  console.error("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY must be set.");
  process.exit(1);
}

const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

let user = null;
for (let page = 1; page <= 50 && !user; page++) {
  const { data, error } = await db.auth.admin.listUsers({ page, perPage: 200 });
  if (error) {
    console.error("Could not list users:", error.message);
    process.exit(1);
  }
  user = data.users.find((u) => (u.email ?? "").toLowerCase() === email) ?? null;
  if (data.users.length < 200) break;
}
if (!user) {
  console.error("No account with that email. Ask them to sign in once at /sign-in, then retry.");
  process.exit(1);
}

const { error } = await db.from("user_roles").upsert({ user_id: user.id, role: "admin" }, { onConflict: "user_id,role", ignoreDuplicates: true });
if (error) {
  console.error("Failed to grant role:", error.message);
  process.exit(1);
}
await db.from("audit_logs").insert({
  actor_id: null,
  action: "role.bootstrap_admin",
  target_type: "user",
  target_id: user.id,
  details: { role: "admin", via: "script" },
});
console.log("Admin role granted.");
