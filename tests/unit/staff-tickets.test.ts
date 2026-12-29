import { describe, expect, it } from "vitest";
import { staffBusPriceSchema, staffTicketSchemaFor } from "@/lib/validation";

const point = "3f0e8f0e-3b0f-4a53-9f43-2a4a5a0e7b11";
const base = { email: "Omar@Example.com", fullName: "Omar Hassan", phone: "", workshopBus: "no", workshopPointId: "", facultyId: "" };
const issues = (offered: boolean, v: object) => {
  const r = staffTicketSchemaFor(offered).safeParse({ ...base, ...v });
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join(".")}:${i.message}`);
};

describe("staff workshop ticket form", () => {
  it("needs only a name, an email and the bus answer", () => {
    expect(issues(true, {})).toEqual([]);
    expect(issues(true, { fullName: "" })[0]).toMatch(/^fullName:/);
    expect(issues(true, { email: "nope" })[0]).toMatch(/^email:/);
  });

  it("asks for a meeting point only with the bus", () => {
    expect(issues(true, { workshopBus: "" })).toEqual(["workshopBus:transport_required"]);
    expect(issues(true, { workshopBus: "yes" })).toEqual(["workshopPointId:transport_point_required"]);
    expect(issues(true, { workshopBus: "yes", workshopPointId: point })).toEqual([]);
    expect(issues(false, { workshopBus: "" })).toEqual([]);
  });

  it("accepts whole prices from 0 and nothing else", () => {
    expect(staffBusPriceSchema.parse(" 50 ")).toBe(50);
    expect(staffBusPriceSchema.parse("0")).toBe(0);
    for (const bad of ["", "-5", "49.5", "abc", "100001"]) expect(staffBusPriceSchema.safeParse(bad).success).toBe(false);
  });
});
