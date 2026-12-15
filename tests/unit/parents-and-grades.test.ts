import { describe, expect, it } from "vitest";
import { workshopAllows } from "@/lib/constants";
import { bookingSchemaFor, parentBookingSchemaFor, parentFieldsSchema, studentFilterSchema, transportPointSchema } from "@/lib/validation";

const open = { summitOpen: true, workshopOpen: true, summitTransport: false, workshopTransport: false, faculties: false };
const student = {
  fullName: "Mona Ali",
  schoolName: "Cairo School",
  governorate: "cairo",
  phone: "",
  certificateType: "igcse",
  privacyAck: true,
};
const issues = (r: { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } }) =>
  Object.fromEntries((r.error?.issues ?? []).map((i) => [String(i.path[0]), i.message]));

describe("grade 9", () => {
  it("can book the summit", () => {
    expect(bookingSchemaFor(open).safeParse({ ...student, schoolYear: "grade_9", wantSummit: true }).success).toBe(true);
  });

  it("can't book the workshop day, and says why on the first submit", () => {
    const r = bookingSchemaFor(open).safeParse({ ...student, schoolYear: "grade_9", wantWorkshop: true, wantSummit: true });
    expect(issues(r)).toEqual({ wantWorkshop: "workshop_grade" });
    // Even while other fields are still missing.
    const partial = bookingSchemaFor(open).safeParse({ schoolYear: "grade_9", wantWorkshop: true });
    expect(issues(partial).wantWorkshop).toBe("workshop_grade");
  });

  it("grades 10–12 still book the workshop day; other grades are refused", () => {
    expect(bookingSchemaFor(open).safeParse({ ...student, schoolYear: "grade_10", wantWorkshop: true }).success).toBe(true);
    expect(issues(bookingSchemaFor(open).safeParse({ ...student, schoolYear: "other", wantSummit: true })).schoolYear).toBe("grade_not_allowed");
    expect(workshopAllows("grade_9")).toBe(false);
    expect(workshopAllows("grade_12")).toBe(true);
    expect(workshopAllows("")).toBe(true);
  });
});

const parent = {
  fullName: "Hoda Ali",
  phone: "0101 234 5678",
  governorate: "giza",
  relation: "mother",
  childName: "Mona Ali",
  childEmail: "Mona@Example.com",
  privacyAck: true,
};

describe("parent booking", () => {
  it("needs only the required fields and normalises the rest", () => {
    const r = parentBookingSchemaFor(open).safeParse(parent);
    expect(r.success).toBe(true);
    expect(r.data).toMatchObject({
      phone: "01012345678",
      childEmail: "mona@example.com",
      childSchool: null,
      childGrade: null,
      occupation: null,
      educationLevel: null,
      heardFrom: null,
      interests: [],
    });
  });

  it("requires phone, relation, child name and child email", () => {
    const r = parentBookingSchemaFor(open).safeParse({ fullName: "Hoda Ali", governorate: "giza", privacyAck: true, phone: "" });
    expect(Object.keys(issues(r)).sort()).toEqual(["childEmail", "childName", "phone", "relation"]);
  });

  it("keeps optional answers and drops duplicate interests", () => {
    const r = parentBookingSchemaFor(open).safeParse({
      ...parent,
      childSchool: "Cairo School",
      childGrade: "grade_9",
      occupation: "Engineer",
      educationLevel: "bachelor",
      heardFrom: "school",
      interests: ["fees", "fees", "majors"],
    });
    expect(r.data).toMatchObject({ childGrade: "grade_9", educationLevel: "bachelor", interests: ["fees", "majors"] });
    expect(parentBookingSchemaFor(open).safeParse({ ...parent, interests: ["parties"] }).success).toBe(false);
  });

  it("asks the bus question when the summit has pickup points, and refuses a closed summit", () => {
    const withBus = parentBookingSchemaFor({ summitOpen: true, summitTransport: true });
    expect(issues(withBus.safeParse(parent)).summitBus).toBe("transport_required");
    expect(issues(withBus.safeParse({ ...parent, summitBus: "yes" })).summitPointId).toBe("transport_point_required");
    expect(withBus.safeParse({ ...parent, summitBus: "no" }).success).toBe(true);
    expect(issues(parentBookingSchemaFor({ summitOpen: false, summitTransport: false }).safeParse(parent)).wantSummit).toBe("day_required");
  });

  it("the profile edit schema has no child email", () => {
    const rest = { ...parent } as Partial<typeof parent>;
    delete rest.childEmail;
    delete rest.privacyAck;
    expect(parentFieldsSchema.safeParse(rest).success).toBe(true);
    expect("childEmail" in (parentFieldsSchema.parse({ ...rest, childEmail: "x@y.z" }) as object)).toBe(false);
  });
});

describe("admin", () => {
  it("filters by attendee type and takes an optional seat limit", () => {
    expect(studentFilterSchema.parse({ type: "parent" }).type).toBe("parent");
    expect(studentFilterSchema.parse({ type: "teacher" }).type).toBeUndefined();
    const point = { name_en: "Maadi", name_ar: "المعادي", sort_order: "0", is_active: true };
    expect(transportPointSchema.parse({ ...point, seat_limit: "" }).seat_limit).toBeNull();
    expect(transportPointSchema.parse({ ...point, seat_limit: "45" }).seat_limit).toBe(45);
    expect(transportPointSchema.safeParse({ ...point, seat_limit: "0" }).success).toBe(false);
  });
});
