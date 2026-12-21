import { describe, expect, it, vi } from "vitest";
import { googleMapsUrl, isShortMapLink } from "@/lib/bus-tracking";
import { pointMapUrl } from "@/lib/transport";

vi.mock("server-only", () => ({}));
const { resolveShortMapLink } = await import("@/lib/services/map-links");

const PLACE =
  "https://www.google.com/maps/place/Seven+Stars+Mall/@29.9974391,31.4113303,15z/data=!4m6!3m5!1s0x0:0x0!8m2!3d30.0044135!4d31.4246679";

/** A fake fetch that answers each URL with a redirect (or a 200 page). */
function fakeFetch(routes: Record<string, string | null>) {
  const calls: string[] = [];
  const impl = (async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    const to = routes[url];
    if (to === undefined) return new Response("nope", { status: 404 });
    if (to === null) return new Response("<html>", { status: 200 });
    return new Response(null, { status: 302, headers: { location: to } });
  }) as typeof fetch;
  return { impl, calls };
}

describe("isShortMapLink", () => {
  it.each([
    ["https://maps.app.goo.gl/zf9Q5XE3RnDrwWG49", true],
    ["Seven Stars Mall https://maps.app.goo.gl/zf9Q5XE3RnDrwWG49", true],
    ["https://goo.gl/maps/abc123", true],
    ["https://goo.gl/abc123", false],
    ["https://example.com/maps.app.goo.gl", false],
    ["30.1, 31.4", false],
  ])("%s → %s", (input, expected) => {
    expect(isShortMapLink(input)).toBe(expected);
  });
});

describe("resolveShortMapLink", () => {
  it("follows the redirect and reads the pin", async () => {
    const { impl } = fakeFetch({ "https://maps.app.goo.gl/zf9Q5XE3RnDrwWG49": PLACE });
    await expect(resolveShortMapLink("https://maps.app.goo.gl/zf9Q5XE3RnDrwWG49", impl)).resolves.toEqual({
      outcome: "resolved",
      location: { lat: 30.0044135, lng: 31.4246679 },
    });
  });

  it("reads the link out of Google Maps' share text", async () => {
    const { impl } = fakeFetch({ "https://maps.app.goo.gl/abc": PLACE });
    const r = await resolveShortMapLink("Seven Stars Mall\nhttps://maps.app.goo.gl/abc", impl);
    expect(r.outcome).toBe("resolved");
  });

  it("says when the link lands on a name with no position", async () => {
    const { impl } = fakeFetch({
      "https://maps.app.goo.gl/name": "https://www.google.com/maps?q=Seven+Stars+Mall",
      "https://www.google.com/maps?q=Seven+Stars+Mall": null,
    });
    await expect(resolveShortMapLink("https://maps.app.goo.gl/name", impl)).resolves.toEqual({ outcome: "no_position" });
  });

  it("never follows a redirect off Google", async () => {
    const { impl, calls } = fakeFetch({
      "https://maps.app.goo.gl/evil": "http://169.254.169.254/latest/meta-data/",
    });
    await expect(resolveShortMapLink("https://maps.app.goo.gl/evil", impl)).resolves.toEqual({ outcome: "invalid" });
    expect(calls).toEqual(["https://maps.app.goo.gl/evil"]);
  });

  it("refuses links that aren't short Google Maps links", async () => {
    const { impl, calls } = fakeFetch({});
    await expect(resolveShortMapLink("https://example.com/x", impl)).resolves.toEqual({ outcome: "invalid" });
    expect(calls).toEqual([]);
  });
});

describe("map links for students", () => {
  it("builds a Google Maps link only when the point is on the map", () => {
    expect(pointMapUrl({ latitude: 30.1, longitude: 31.4 })).toBe("https://www.google.com/maps/search/?api=1&query=30.1,31.4");
    expect(pointMapUrl({ latitude: null, longitude: null })).toBeNull();
    expect(pointMapUrl({})).toBeNull();
    expect(googleMapsUrl({ lat: 30.1, lng: 31.4 })).toBe(pointMapUrl({ latitude: 30.1, longitude: 31.4 }));
  });
});
