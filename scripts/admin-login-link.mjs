#!/usr/bin/env node
/**
 * Operator tool: get into the admin dashboard without waiting for email.
 *
 *   npm run admin:login -- you@example.com
 *
 * Using the service-role key from .env.local it:
 *   1. creates the account (email confirmed) if it doesn't exist,
 *   2. grants the admin role (audited),
 *   3. prints a ONE-TIME sign-in link that opens /admin.
 *
 * Run it only on your own machine. Anyone with the link can sign in as that
 * account until it is used or expires — don't share it.
 */
import { createClient } from "@supabase/supabase-js";

const email = (process.argv[2] ?? "").trim().toLowerCase();
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
const site = (process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000").replace(/\/$/, "");

if (!email.includes("@")) {
  console.error("Usage: npm run admin:login -- you@example.com");
  process.exit(1);
}
if (!url || !key) {
  console.error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SECRET_KEY. Is the file named exactly .env.local?");
  process.exit(1);
}

const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

async function findUser() {
  for (let page = 1; page <= 50; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw new Error(`Could not list users: ${error.message}`);
    const hit = data.users.find((u) => (u.email ?? "").toLowerCase() === email);
    if (hit) return hit;
    if (data.users.length < 200) return null;
  }
  return null;
}

try {
  let user = await findUser();
  if (!user) {
    const { data, error } = await db.auth.admin.createUser({ email, email_confirm: true });
    if (error) throw new Error(`Could not create user: ${error.message}`);
    user = data.user;
    console.log(`Created account ${email}`);
  }

  const { error: roleError } = await db
    .from("user_roles")
    .upsert({ user_id: user.id, role: "admin" }, { onConflict: "user_id,role", ignoreDuplicates: true });
  if (roleError) {
    throw new Error(
      `Could not grant admin (${roleError.message}). Did you run supabase/setup.sql in the Supabase SQL Editor?`,
    );
  }
  await db.from("audit_logs").insert({
    actor_id: null,
    action: "role.bootstrap_admin",
    target_type: "user",
    target_id: user.id,
    details: { role: "admin", via: "admin-login-link" },
  });

  const { data: link, error: linkError } = await db.auth.admin.generateLink({ type: "magiclink", email });
  if (linkError || !link?.properties?.hashed_token) {
    throw new Error(`Could not create sign-in link: ${linkError?.message ?? "no token returned"}`);
  }
  const type = link.properties.verification_type ?? "magiclink";
  const signIn = `${site}/auth/callback?token_hash=${encodeURIComponent(link.properties.hashed_token)}&type=${type}&next=%2Fadmin`;

  console.log(`\n${email} is an admin.`);
  console.log("Open this one-time link in your browser (with `npm run dev` running):\n");
  console.log(signIn);
  console.log("\nIt works once and expires soon. Run the command again for a new link.");
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
