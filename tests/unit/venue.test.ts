import { describe, expect, it } from "vitest";
import { renderTicketEmail } from "@/lib/services/email/templates";
import { venueDirectionsUrl, venueEmbedUrl, venueLocation, venueMapUrl } from "@/lib/venue";

describe("venue location", () => {
  it("points directions at the school's coordinates", () => {
    const url = new URL(venueDirectionsUrl());
    expect(url.hostname).toBe("www.google.com");
    expect(url.searchParams.get("api")).toBe("1");
    expect(url.searchParams.get("destination")).toBe(`${venueLocation.lat},${venueLocation.lng}`);
  });

  it("uses the organiser's map link when set, else the school's place page", () => {
    expect(venueMapUrl(null)).toBe(`https://www.google.com/maps?cid=${venueLocation.cid}`);
    expect(venueMapUrl("https://maps.app.goo.gl/abc")).toBe("https://maps.app.goo.gl/abc");
  });

  it("embeds the map in the page language", () => {
    const ar = new URL(venueEmbedUrl("ar"));
    expect(ar.searchParams.get("hl")).toBe("ar");
    expect(ar.searchParams.get("output")).toBe("embed");
  });

  it("adds a directions link to the ticket email in both languages", () => {
    const base = {
      kind: "registration_confirmation" as const,
      name: "Mona",
      reference: "BSL-7KQ4-M2XD",
      eventTitle: "Bousla Summit",
      dateText: null,
      venueText: "Seven Pillars International School",
      dashboardUrl: "https://bousla.example/sign-in",
      directionsUrl: venueDirectionsUrl(),
    };
    const en = renderTicketEmail({ ...base, locale: "en" });
    expect(en.html).toContain("Get directions on Google Maps");
    expect(en.html).toContain("destination=30.0265343,31.6816084");
    expect(en.text).toContain(`Get directions on Google Maps: ${venueDirectionsUrl()}`);
    const ar = renderTicketEmail({ ...base, locale: "ar" });
    expect(ar.html).toContain("الاتجاهات على خرائط جوجل");
    expect(renderTicketEmail({ ...base, locale: "en", directionsUrl: null }).html).not.toContain("Get directions");
  });
});
