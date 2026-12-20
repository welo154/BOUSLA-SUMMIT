import { describe, expect, it } from "vitest";
import { bookFailure } from "@/lib/booking-outcome";
import { en } from "@/lib/i18n/en";
import { ar } from "@/lib/i18n/ar";
import { adminParentEditSchema, adminPaymentChoiceSchema, adminStudentEditSchema } from "@/lib/validation";

const student = {
  email: "  Mona.Adel@Example.com ",
  fullName: "Mona Adel",
  schoolName: "Seven Pillars",
  schoolYear: "grade_11",
  certificateType: "igcse",
  governorate: "cairo",
  phone: "010 1234 5678",
  marketingOptIn: true,
};

describe("admin student edit", () => {
  it("accepts a full edit and normalises the email and phone", () => {
    const r = adminStudentEditSchema.parse(student);
    expect(r.email).toBe("mona.adel@example.com");
    expect(r.phone).toBe("01012345678");
    expect(r.certificateType).toBe("igcse");
  });

  it("rejects a bad email and a missing name", () => {
    const r = adminStudentEditSchema.safeParse({ ...student, email: "not-an-email", fullName: "" });
    expect(r.success).toBe(false);
    const paths = r.success ? [] : r.error.issues.map((i) => i.path[0]);
    expect(paths).toContain("email");
    expect(paths).toContain("fullName");
  });

  it("lets an admin keep grade 9 or other (any grade the profile allows)", () => {
    expect(adminStudentEditSchema.safeParse({ ...student, schoolYear: "grade_9" }).success).toBe(true);
  });

  it("edits a parent with optional questions left empty", () => {
    const r = adminParentEditSchema.parse({
      email: "hoda@example.com",
      fullName: "Hoda Mostafa",
      phone: "01012345678",
      governorate: "cairo",
      relation: "mother",
      childName: "Mona Adel",
      childSchool: "",
      childGrade: "",
      occupation: "",
      educationLevel: "",
      heardFrom: "",
      interests: [],
      marketingOptIn: false,
    });
    expect(r.childGrade).toBeNull();
    expect(r.interests).toEqual([]);
  });
});

describe("admin add: payment choice", () => {
  it("defaults to paid and accepts later", () => {
    expect(adminPaymentChoiceSchema.parse(undefined)).toBe("paid");
    expect(adminPaymentChoiceSchema.parse("nonsense")).toBe("paid");
    expect(adminPaymentChoiceSchema.parse("later")).toBe("later");
  });
});

describe("booking failures shared by the public form and the admin page", () => {
  it("maps database outcomes to form errors", () => {
    expect(bookFailure({ outcome: "closed", day: "workshop" })).toEqual({ ok: false, formError: "closed", day: "workshop" });
    expect(bookFailure({ outcome: "sold_out", day: "summit" }).formError).toBe("sold_out");
    expect(bookFailure({ outcome: "transport_full", day: "summit" }).fieldErrors).toEqual({ summitPointId: "transport_point_full" });
    expect(bookFailure({ outcome: "something_new" }).formError).toBe("failed");
  });
});

describe("translations", () => {
  it("has every new admin string in Arabic", () => {
    for (const group of ["add", "edit", "remove"] as const) {
      expect(Object.keys(ar.admin[group]).sort()).toEqual(Object.keys(en.admin[group]).sort());
    }
    for (const key of ["staff_account", "email_taken", "staff_email_locked"] as const) expect(ar.validation[key]).toBeTruthy();
  });
});
