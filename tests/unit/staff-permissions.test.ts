import { describe, expect, it } from "vitest";
import { generateTempPassword, isStaffPermission, normalizePermissions, teamLanding } from "@/lib/staff-permissions";
import { staffAccessSchema } from "@/lib/validation";

describe("staff permissions", () => {
  it("normalizes to the display order without duplicates or unknown roles", () => {
    expect(normalizePermissions(["admin", "staff", "staff", "bus_moderator"])).toEqual(["staff", "admin"]);
    expect(isStaffPermission("approver")).toBe(true);
    expect(isStaffPermission("bus_moderator")).toBe(false);
  });

  it("validates the add/change request", () => {
    expect(staffAccessSchema.safeParse({ email: "a@b.co", permissions: ["staff", "approver"] }).success).toBe(true);
    expect(staffAccessSchema.safeParse({ email: "a@b.co", permissions: [] }).success).toBe(true);
    expect(staffAccessSchema.safeParse({ email: "a@b.co", permissions: ["bus_moderator"] }).success).toBe(false);
    expect(staffAccessSchema.safeParse({ email: "nope", permissions: ["staff"] }).success).toBe(false);
  });

  it("sends each team member to the page for their job after signing in", () => {
    expect(teamLanding(new Set(["admin"]), "/admin/students")).toBe("/admin/students");
    expect(teamLanding(new Set(["approver"]), "/admin")).toBe("/admin/payments");
    expect(teamLanding(new Set(["approver"]), "/admin/payments?status=paid")).toBe("/admin/payments?status=paid");
    expect(teamLanding(new Set(["staff"]), "/admin")).toBe("/staff/scan");
    expect(teamLanding(new Set(["staff", "approver"]), "/staff/scan")).toBe("/staff/scan");
    expect(teamLanding(new Set(["staff"]), "/administrator")).toBe("/administrator");
    expect(teamLanding(new Set(["bus_moderator"]), "/admin")).toBe("/staff/bus");
    expect(teamLanding(new Set(["bus_moderator"]), "/staff/scan")).toBe("/staff/bus");
    expect(teamLanding(new Set(["bus_moderator"]), "/staff/bus")).toBe("/staff/bus");
    expect(teamLanding(new Set(["staff"]), "/staff/bus")).toBe("/staff/scan");
    expect(teamLanding(new Set(["approver"]), "/staff/account")).toBe("/staff/account");
  });

  it("makes readable, strong one-time passwords", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const p = generateTempPassword();
      expect(p).toMatch(/^[A-Za-z2-9]{4}-[A-Za-z2-9]{4}-[A-Za-z2-9]{4}$/);
      expect(p).toMatch(/[A-Z]/);
      expect(p).toMatch(/[a-z]/);
      expect(p).toMatch(/[2-9]/);
      expect(p).not.toMatch(/[0O1lI]/);
      seen.add(p);
    }
    expect(seen.size).toBe(200);
  });
});
