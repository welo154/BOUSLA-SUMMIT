import { describe, expect, it } from "vitest";
import { ar } from "@/lib/i18n/ar";
import { en } from "@/lib/i18n/en";
import { buildInsights, cairoDay, eventCountdown, shiftDay, type InsightRow } from "@/lib/insights";

const row = (over: Partial<InsightRow>): InsightRow => ({
  registration_id: Math.random().toString(36),
  full_name: "Test",
  school_name: "School",
  school_year: "grade_10",
  governorate: "cairo",
  ticket_status: "active",
  registered_at: "2026-12-11T10:00:00.000Z",
  checked_in_at: null,
  ...over,
});

describe("admin insights", () => {
  // 11 Dec 2026, 18:30 Cairo (UTC+2)
  const now = new Date("2026-12-11T16:30:00.000Z");

  it("buckets registrations by Cairo day, including the late-night edge", () => {
    expect(cairoDay("2026-12-10T22:30:00.000Z")).toBe("2026-12-11");
    const ins = buildInsights(
      [row({ registered_at: "2026-12-10T22:30:00.000Z" }), row({ registered_at: "2026-12-10T21:30:00.000Z" })],
      now,
    );
    expect(ins.daily).toHaveLength(14);
    expect(ins.daily.at(-1)).toEqual({ day: "2026-12-11", count: 1 });
    expect(ins.daily.at(-2)).toEqual({ day: "2026-12-10", count: 1 });
    expect(ins.today).toBe(1);
  });

  it("compares this week with the previous week", () => {
    const ins = buildInsights(
      [
        row({ registered_at: "2026-12-05T10:00:00.000Z" }), // day -6 → this week
        row({ registered_at: "2026-12-04T10:00:00.000Z" }), // day -7 → previous week
        row({ registered_at: "2026-11-28T10:00:00.000Z" }), // day -13 → previous week
        row({ registered_at: "2026-11-27T10:00:00.000Z" }), // day -14 → neither
      ],
      now,
    );
    expect(ins.last7).toBe(1);
    expect(ins.prev7).toBe(2);
  });

  it("counts only confirmed tickets in breakdowns and folds small governorates into Other", () => {
    const rows = [
      row({ governorate: "cairo" }),
      row({ governorate: "cairo" }),
      row({ governorate: "giza", school_year: "grade_12" }),
      row({ governorate: "aswan", ticket_status: "cancelled" }),
      row({ governorate: "luxor", ticket_status: "checked_in", checked_in_at: "2026-12-11T16:00:00.000Z" }),
    ];
    const ins = buildInsights(rows, now, 14, 2);
    expect(ins.topGovernorates).toEqual([
      { key: "cairo", count: 2 },
      { key: "giza", count: 1 },
    ]);
    expect(ins.otherGovernorates).toBe(1);
    expect(ins.byYear.find((y) => y.key === "grade_12")?.count).toBe(1);
    expect(ins.byYear.reduce((s, y) => s + y.count, 0)).toBe(4);
    expect(ins.checkinsLastHour).toBe(1);
    expect(ins.lastCheckinAt).toBe("2026-12-11T16:00:00.000Z");
    expect(ins.recentCheckins).toHaveLength(1);
  });

  it("does calendar arithmetic across month boundaries", () => {
    expect(shiftDay("2026-03-01", -1)).toBe("2026-02-28");
    expect(shiftDay("2026-12-31", 1)).toBe("2027-01-01");
  });

  it("describes where the event is relative to now", () => {
    expect(eventCountdown(null, null, now)).toEqual({ kind: "unscheduled" });
    expect(eventCountdown("2027-01-30T07:00:00.000Z", null, now)).toEqual({ kind: "days", days: 50 });
    expect(eventCountdown("2026-12-12T07:00:00.000Z", null, now)).toEqual({ kind: "days", days: 1 });
    expect(eventCountdown("2026-12-11T18:00:00.000Z", null, now)).toEqual({ kind: "today" });
    expect(eventCountdown("2026-12-11T08:00:00.000Z", "2026-12-11T20:00:00.000Z", now)).toEqual({ kind: "live" });
    expect(eventCountdown("2026-12-10T08:00:00.000Z", "2026-12-10T16:00:00.000Z", now)).toEqual({ kind: "ended" });
    expect(eventCountdown("2026-12-10T08:00:00.000Z", null, now)).toEqual({ kind: "ended" });
  });

  it("has every dashboard string in both languages", () => {
    expect(Object.keys(ar.admin.dashboard).sort()).toEqual(Object.keys(en.admin.dashboard).sort());
  });
});
