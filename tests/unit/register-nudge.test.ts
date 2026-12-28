import { describe, expect, it } from "vitest";
import {
  NUDGE_SNOOZE_MS,
  decideNudge,
  isFewSeats,
  isNudgeHiddenPath,
  isNudgeSnoozed,
  takenPercent,
} from "@/lib/register-nudge";

const open = { kind: "open" } as const;
const stats = { remaining: 420, capacity: 600 };

describe("register nudge: when to offer it", () => {
  it("offers real seat counts while registration is open", () => {
    expect(decideNudge({ day: "workshop", registration: open, stats, viewer: null })).toEqual({ day: "workshop", seats: stats });
  });

  it("is never offered when registration isn't open", () => {
    for (const registration of [
      { kind: "closed" },
      { kind: "sold_out" },
      { kind: "unavailable" },
      { kind: "not_yet", opensAt: "2027-01-01T00:00:00Z" },
    ] as const) {
      expect(decideNudge({ day: "workshop", registration, stats, viewer: null })).toBeNull();
    }
  });

  it("is hidden for students who already have a ticket and for organisers", () => {
    expect(decideNudge({ day: "workshop", registration: open, stats, viewer: { hasTicket: true, isStaff: false } })).toBeNull();
    expect(decideNudge({ day: "workshop", registration: open, stats, viewer: { hasTicket: false, isStaff: true } })).toBeNull();
    expect(decideNudge({ day: "workshop", registration: open, stats, viewer: { hasTicket: false, isStaff: false } })).not.toBeNull();
  });

  it("drops the numbers instead of inventing them when stats are missing or odd", () => {
    expect(decideNudge({ day: "workshop", registration: open, stats: null, viewer: null })).toEqual({ day: "workshop", seats: null });
    expect(decideNudge({ day: "workshop", registration: open, stats: { remaining: 5, capacity: 0 }, viewer: null })).toEqual({ day: "workshop", seats: null });
    expect(decideNudge({ day: "workshop", registration: open, stats: { remaining: Number.NaN, capacity: 600 }, viewer: null })).toEqual({
      day: "workshop",
      seats: null,
    });
    // Never shows more seats left than the capacity.
    expect(decideNudge({ day: "workshop", registration: open, stats: { remaining: 700, capacity: 600 }, viewer: null })).toEqual({
      day: "workshop",
      seats: { remaining: 600, capacity: 600 },
    });
  });
});

describe("register nudge: pages", () => {
  it("stays off the flows and areas where it would get in the way", () => {
    for (const p of ["/register", "/sign-in", "/dashboard", "/admin", "/admin/students", "/admin-login", "/staff/scan", "/auth/expired", "/dev/ticket-preview"]) {
      expect(isNudgeHiddenPath(p), p).toBe(true);
    }
  });
  it("shows on public pages", () => {
    for (const p of ["/", "/registered-elsewhere", "/signing"]) expect(isNudgeHiddenPath(p), p).toBe(false);
  });
});

describe("register nudge: dismissal", () => {
  const now = 1_800_000_000_000;
  it("remembers a dismissal for the snooze window, then shows again", () => {
    expect(isNudgeSnoozed(null, now)).toBe(false);
    expect(isNudgeSnoozed(String(now - 1000), now)).toBe(true);
    expect(isNudgeSnoozed(String(now - NUDGE_SNOOZE_MS + 1), now)).toBe(true);
    expect(isNudgeSnoozed(String(now - NUDGE_SNOOZE_MS), now)).toBe(false);
  });
  it("ignores corrupt or future values", () => {
    expect(isNudgeSnoozed("banana", now)).toBe(false);
    expect(isNudgeSnoozed(String(now + 60_000), now)).toBe(false);
  });
});

describe("register nudge: seat display", () => {
  it("flags few seats under 20 or 10% of capacity", () => {
    expect(isFewSeats({ remaining: 20, capacity: 100 })).toBe(true);
    expect(isFewSeats({ remaining: 60, capacity: 600 })).toBe(true);
    expect(isFewSeats({ remaining: 61, capacity: 600 })).toBe(false);
  });
  it("computes the share already taken", () => {
    expect(takenPercent({ remaining: 150, capacity: 600 })).toBe(75);
    expect(takenPercent({ remaining: 600, capacity: 600 })).toBe(0);
  });
});
