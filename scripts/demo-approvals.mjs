#!/usr/bin/env node
/**
 * Demo payments for showing or testing the admin "Receipts to check" queue.
 *
 *   npm run demo:add      adds 10 demo students, each with an InstaPay
 *                         screenshot uploaded and waiting for approval
 *   npm run demo:remove   deletes every demo student, order and screenshot
 *
 * Prefer SQL? supabase/demo-approvals.sql adds the same 10 (upload the
 * screenshots to Storage by hand first, see the top of that file).
 *
 * Every demo account uses an email like demo-approval-01@example.com
 * (example.com is reserved and never receives mail), and every screenshot
 * says "DEMO RECEIPT". Two of them are deliberately short (50 instead of 100,
 * 100 instead of 150) so the "amount doesn't match" case can be tried too.
 *
 * The demo students get an order only: no seat or ticket is held, so the
 * public attendee counter, seats left, buses and capacity don't change, and
 * they don't appear in the Students list. Approving one marks the order paid
 * (it shows under Paid and in the revenue total until you remove the demo).
 *
 * Uses the service-role key from the environment; prints no secrets.
 */
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const RECEIPT_BUCKET = "payment-receipts";
const EMAIL_PREFIX = "demo-approval-";
const EMAIL_DOMAIN = "example.com";

/** paid = the amount on the screenshot; the order's amount is the package's current price. */
const DEMO = [
  { name: "Youssef Ahmed Hassan", pkg: "summit", paid: 100, school: "Cairo Language School", year: "grade_11", gov: "cairo", note: null },
  { name: "Mariam Khaled Mostafa", pkg: "summit_bus", paid: 150, school: "Al Alsson School", year: "grade_10", gov: "giza", note: "Paid from my mother's account" },
  { name: "Omar Tarek Abdelrahman", pkg: "both", paid: 300, school: "Manarat Al Farouk", year: "grade_12", gov: "cairo", note: null },
  { name: "Salma Hany Ibrahim", pkg: "workshop", paid: 250, school: "El Nasr Girls' College", year: "grade_11", gov: "alexandria", note: null },
  { name: "Ahmed Mahmoud Fathy", pkg: "both_buses", paid: 400, school: "Modern Education School", year: "grade_12", gov: "giza", note: "Transfer from my father, Mahmoud Fathy" },
  { name: "Nour Wael Saeed", pkg: "summit", paid: 50, school: "Futures Language School", year: "grade_10", gov: "cairo", note: "I'll send the rest tomorrow" },
  { name: "Hana Sherif Adel", pkg: "both_summit_bus", paid: 350, school: "Port Said School", year: "grade_11", gov: "cairo", note: null },
  { name: "Karim Mohamed Ali", pkg: "workshop_bus", paid: 300, school: "Rowad Language School", year: "grade_12", gov: "qalyubia", note: null },
  { name: "Laila Amr Gamal", pkg: "summit_bus", paid: 100, school: "Nefertari International", year: "grade_9", gov: "giza", note: null },
  { name: "Ziad Hossam Nabil", pkg: "both", paid: 300, school: "Dar El Tarbiah", year: "grade_10", gov: "cairo", note: "Paid in two transfers, this is the full amount" },
];

const command = process.argv[2];
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;

if (command !== "add" && command !== "remove") {
  console.error("Usage: node --env-file=.env.local scripts/demo-approvals.mjs <add|remove>");
  process.exit(1);
}
if (!url || !key) {
  console.error("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY must be set.");
  process.exit(1);
}

const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
const emailFor = (i) => `${EMAIL_PREFIX}${String(i + 1).padStart(2, "0")}@${EMAIL_DOMAIN}`;
const isDemoEmail = (e) => new RegExp(`^${EMAIL_PREFIX}\\d{2}@${EMAIL_DOMAIN.replace(".", "\\.")}$`).test((e ?? "").toLowerCase());

/** Every auth account with a demo email. */
async function demoUsers() {
  const found = [];
  for (let page = 1; page <= 100; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw new Error(`Could not list users: ${error.message}`);
    found.push(...data.users.filter((u) => isDemoEmail(u.email)));
    if (data.users.length < 200) break;
  }
  return found;
}

async function remove() {
  const users = await demoUsers();
  if (users.length === 0) {
    console.log("No demo students found. Nothing to remove.");
    return;
  }
  const ids = users.map((u) => u.id);
  // Screenshots first: deleting the account doesn't delete its files.
  for (const id of ids) {
    const { data: orders } = await db.from("orders").select("id").eq("user_id", id);
    const paths = [];
    for (const o of orders ?? []) {
      const { data: files } = await db.storage.from(RECEIPT_BUCKET).list(`${id}/${o.id}`);
      for (const f of files ?? []) paths.push(`${id}/${o.id}/${f.name}`);
    }
    if (paths.length) {
      const { error } = await db.storage.from(RECEIPT_BUCKET).remove(paths);
      if (error) console.warn(`Could not delete screenshots of one demo student: ${error.message}`);
    }
  }
  // Screenshots uploaded by hand for supabase/demo-approvals.sql.
  const { data: manual } = await db.storage.from(RECEIPT_BUCKET).list("demo");
  const manualPaths = (manual ?? []).filter((f) => /^demo-receipt-\d{2}\.png$/.test(f.name)).map((f) => `demo/${f.name}`);
  if (manualPaths.length) await db.storage.from(RECEIPT_BUCKET).remove(manualPaths);
  // Emails a demo review queued (e.g. "payment rejected"), so none go out.
  await db.from("email_outbox").delete().in("user_id", ids);
  let removed = 0;
  for (const id of ids) {
    // Profile and orders are deleted with the account (on delete cascade).
    const { error } = await db.auth.admin.deleteUser(id);
    if (error) console.warn(`Could not delete a demo account: ${error.message}`);
    else removed++;
  }
  console.log(`Removed ${removed} demo student(s) with their orders and screenshots.`);
}

async function add() {
  const existing = await demoUsers();
  if (existing.length) {
    console.error(`${existing.length} demo student(s) already exist. Run "npm run demo:remove" first, then add again.`);
    process.exit(1);
  }
  const { data: packages, error: pkgError } = await db.from("ticket_packages").select("code, includes_summit, summit_bus, includes_workshop, workshop_bus, price_egp");
  if (pkgError || !packages?.length) {
    console.error("Could not read ticket prices:", pkgError?.message ?? "no packages");
    process.exit(1);
  }
  const byCode = new Map(packages.map((p) => [p.code, p]));
  const now = Date.now();

  let added = 0;
  for (const [i, d] of DEMO.entries()) {
    const pkg = byCode.get(d.pkg);
    if (!pkg) {
      console.warn(`Skipped ${d.name}: package "${d.pkg}" not found.`);
      continue;
    }
    const email = emailFor(i);
    const { data: created, error: userError } = await db.auth.admin.createUser({
      email,
      email_confirm: true,
      user_metadata: { registered_via: "demo", demo: true },
    });
    if (userError || !created?.user) {
      console.warn(`Skipped ${email}: ${userError?.message ?? "no account"}`);
      continue;
    }
    const userId = created.user.id;
    const fail = async (what, message) => {
      console.warn(`Skipped ${email}: ${what} failed (${message}).`);
      await db.auth.admin.deleteUser(userId).catch(() => null);
    };

    const { error: profileError } = await db.from("profiles").insert({
      id: userId,
      email,
      full_name: d.name,
      school_name: d.school,
      school_year: d.year,
      governorate: d.gov,
      phone: `+20100000${String(i + 1).padStart(4, "0")}`,
      preferred_locale: i % 3 === 0 ? "ar" : "en",
      certificate_type: "thanaweya_amma",
      privacy_ack_at: new Date(now).toISOString(),
    });
    if (profileError) {
      await fail("profile", profileError.message);
      continue;
    }

    // Staggered over the last few hours, oldest first in the queue.
    const bookedAt = new Date(now - (4 * 60 - i * 15) * 60_000);
    const uploadedAt = new Date(bookedAt.getTime() + 6 * 60_000);
    const orderId = randomUUID();
    const path = `${userId}/${orderId}/${randomUUID()}.png`;
    const bytes = await readFile(new URL(`./demo-receipts/demo-receipt-${String(i + 1).padStart(2, "0")}.png`, import.meta.url));
    const upload = await db.storage.from(RECEIPT_BUCKET).upload(path, bytes, { contentType: "image/png", upsert: false });
    if (upload.error) {
      await fail("screenshot upload", upload.error.message);
      continue;
    }

    const { error: orderError } = await db.from("orders").insert({
      id: orderId,
      user_id: userId,
      includes_summit: pkg.includes_summit,
      summit_bus: pkg.summit_bus,
      includes_workshop: pkg.includes_workshop,
      workshop_bus: pkg.workshop_bus,
      amount_egp: pkg.price_egp,
      status: "in_review",
      hold_expires_at: null,
      receipt_path: path,
      receipt_uploaded_at: uploadedAt.toISOString(),
      payer_note: d.note,
      created_at: bookedAt.toISOString(),
    });
    if (orderError) {
      await db.storage.from(RECEIPT_BUCKET).remove([path]);
      await fail("order", orderError.message);
      continue;
    }
    added++;
    const flag = d.paid !== pkg.price_egp ? `  (screenshot shows ${d.paid} EGP)` : "";
    console.log(`Added ${email}  ${d.name}  ${pkg.price_egp} EGP${flag}`);
  }
  await db.from("audit_logs").insert({
    actor_id: null,
    action: "demo.approvals_added",
    target_type: "system",
    target_id: "demo-approvals",
    details: { count: added, via: "script" },
  });
  console.log(`\n${added} demo student(s) are waiting in Admin → Payments → Receipts to check.`);
  console.log('Remove them all with: npm run demo:remove');
}

try {
  if (command === "add") await add();
  else await remove();
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
}
