import { describe, expect, it } from "vitest";
import { renderTicketEmail } from "@/lib/services/email/templates";
import { eventVenue, venuePosition } from "@/lib/venue";

const none = { venue_name_en: null, venue_name_ar: null, venue_address_en: null, venue_address_ar: null, map_url: null };
const hall = { ...none, venue_name_en: "New Hall", venue_name_ar: "القاعة الجديدة", venue_address_en: "1 Nile St, Cairo", venue_address_ar: "١ شارع النيل" };

describe("event venue", () => {
  it("is null until the venue has a name, even with a leftover address or map link", () => {
    expect(eventVenue(none, "en")).toBeNull();
    const leftover = { ...hall, venue_name_en: null, venue_name_ar: "", map_url: "https://www.google.com/maps?q=30.1,31.4" };
    expect(eventVenue(leftover, "ar")).toBeNull();
    expect(venuePosition(leftover)).toBeNull();
  });

  it("builds map, directions and embed from the saved name and address", () => {
    const v = eventVenue(hall, "ar")!;
    expect(v.name).toBe("القاعة الجديدة");
    expect(new URL(v.directionsUrl).searchParams.get("destination")).toBe("New Hall, 1 Nile St, Cairo");
    expect(new URL(v.mapUrl).searchParams.get("query")).toBe("New Hall, 1 Nile St, Cairo");
    expect(new URL(v.embedUrl).searchParams.get("hl")).toBe("ar");
    expect(new URL(v.embedUrl).searchParams.get("output")).toBe("embed");
  });

  it("prefers the organiser's map link and its exact position", () => {
    const map_url = "https://www.google.com/maps?q=30.1,31.4";
    const v = eventVenue({ ...hall, map_url }, "en")!;
    expect(v.mapUrl).toBe(map_url);
    expect(new URL(v.directionsUrl).searchParams.get("destination")).toBe("30.1,31.4");
    expect(venuePosition({ ...hall, map_url })).toEqual({ lat: 30.1, lng: 31.4, name_en: "New Hall", name_ar: "القاعة الجديدة" });
  });

  it("falls back to the other language when only one name is saved", () => {
    expect(eventVenue({ ...none, venue_name_en: "New Hall" }, "ar")?.name).toBe("New Hall");
  });

  it("adds a directions link to the ticket email in both languages", () => {
    const base = {
      kind: "registration_confirmation" as const,
      name: "Mona",
      reference: "BSL-7KQ4-M2XD",
      eventTitle: "Bousla Summit",
      dateText: null,
      venueText: "New Hall",
      dashboardUrl: "https://bousla.example/sign-in",
      directionsUrl: eventVenue(hall, "en")!.directionsUrl,
    };
    const en = renderTicketEmail({ ...base, locale: "en" });
    expect(en.html).toContain("Get directions on Google Maps");
    expect(en.html).toContain("destination=New%20Hall");
    expect(en.text).toContain(`Get directions on Google Maps: ${base.directionsUrl}`);
    const ar = renderTicketEmail({ ...base, locale: "ar" });
    expect(ar.html).toContain("الاتجاهات على خرائط جوجل");
    expect(renderTicketEmail({ ...base, locale: "en", directionsUrl: null }).html).not.toContain("Get directions");
  });

  it("emails say the venue is to be announced when it is empty", () => {
    const base = { kind: "registration_confirmation" as const, name: "Mona", reference: "BSL-7KQ4-M2XD", eventTitle: "Bousla Summit", dateText: null, venueText: null, dashboardUrl: "https://bousla.example/sign-in", directionsUrl: null };
    expect(renderTicketEmail({ ...base, locale: "en" }).text).toMatch(/Venue: To be announced/i);
    expect(renderTicketEmail({ ...base, locale: "ar" }).text).toContain("المكان: ");
  });
});
