import { randomInt } from "node:crypto";

/**
 * Organiser-team permissions, stored as rows in public.user_roles.
 *   staff    → scan tickets at the door
 *   approver → check InstaPay receipts (approve / send back)
 *   admin    → everything
 * One person may hold several. 'bus_moderator' is managed per bus instead.
 */
export const STAFF_PERMISSIONS = ["staff", "approver", "admin"] as const;
export type StaffPermission = (typeof STAFF_PERMISSIONS)[number];

export function isStaffPermission(value: unknown): value is StaffPermission {
  return typeof value === "string" && (STAFF_PERMISSIONS as readonly string[]).includes(value);
}

/** Sorted, de-duplicated list in the display order above. */
export function normalizePermissions(values: readonly string[]): StaffPermission[] {
  return STAFF_PERMISSIONS.filter((p) => values.includes(p));
}

/** The page for a team member's job: admin, scanner, payments, then My bus. */
export function teamHome(roles: Set<string>): string {
  if (roles.has("admin")) return "/admin";
  if (roles.has("staff")) return "/staff/scan";
  if (roles.has("approver")) return "/admin/payments";
  if (roles.has("bus_moderator")) return "/staff/bus";
  return "/dashboard";
}

const under = (path: string, base: string) => path === base || path.startsWith(`${base}/`) || path.startsWith(`${base}?`);

/**
 * Where a team member lands after the password sign-in: the page they asked
 * for when their permissions cover it, otherwise the page for their job
 * (payments for approvers, the scanner for door staff, My bus for bus
 * moderators).
 */
export function teamLanding(roles: Set<string>, next: string): string {
  if (roles.has("admin")) return next;
  const allowed =
    (under(next, "/admin/payments") && roles.has("approver")) ||
    (under(next, "/staff/scan") && roles.has("staff")) ||
    (under(next, "/staff/bus") && roles.has("bus_moderator")) ||
    (!under(next, "/admin") && !under(next, "/staff/scan") && !under(next, "/staff/bus"));
  return allowed ? next : teamHome(roles);
}

// No 0/O, 1/l/I: the password is read aloud or typed from a chat message.
const UPPER = "ABCDEFGHJKMNPQRSTUVWXYZ";
const LOWER = "abcdefghijkmnpqrstuvwxyz";
const DIGITS = "23456789";
const ALL = UPPER + LOWER + DIGITS;

/**
 * A one-time starting password the organiser hands over (e.g. on WhatsApp),
 * so adding a team member never needs an email. Three groups of four with
 * upper, lower and digits guaranteed: "Kp7m-Q2xz-9TfR" (~70 bits).
 */
export function generateTempPassword(): string {
  const chars = Array.from({ length: 12 }, () => ALL[randomInt(ALL.length)]!);
  // Guarantee one of each class at distinct random positions.
  const slots = new Set<number>();
  while (slots.size < 3) slots.add(randomInt(12));
  const [a, b, c] = [...slots];
  chars[a!] = UPPER[randomInt(UPPER.length)]!;
  chars[b!] = LOWER[randomInt(LOWER.length)]!;
  chars[c!] = DIGITS[randomInt(DIGITS.length)]!;
  return `${chars.slice(0, 4).join("")}-${chars.slice(4, 8).join("")}-${chars.slice(8).join("")}`;
}
