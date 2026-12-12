import { describe, expect, it } from "vitest";
import { parseTrackerRequest, parseTrackerTime, traccarSetupLink } from "@/lib/tracker-protocol";

const TOKEN = "busAbcdefghijklmnopqrstuvwxyz012345";
const q = (s: string) => new URLSearchParams(s);

describe("tracker protocol", () => {
  it("reads OsmAnd query parameters (speed in knots by default)", () => {
    const fix = parseTrackerRequest(q(`id=${TOKEN}&lat=30.05&lon=31.33&timestamp=1770280000&speed=10&bearing=90&accuracy=8&batt=73`), {});
    expect(fix).toMatchObject({ token: TOKEN, lat: 30.05, lng: 31.33, heading: 90, accuracy: 8, battery: 73 });
    expect(fix!.speedMps).toBeCloseTo(5.14444);
    expect(fix!.recordedAt!.toISOString()).toBe("2026-02-05T08:26:40.000Z");
  });

  it("reads form posts, deviceid, location=lat,lon and speedUnit", () => {
    const fix = parseTrackerRequest(q(""), { form: q(`deviceid=${TOKEN}&location=30.1,31.4&speed=36&speedUnit=kmh&timestamp=2027-02-05 10:00:00`) });
    expect(fix).toMatchObject({ lat: 30.1, lng: 31.4 });
    expect(fix!.speedMps).toBeCloseTo(10);
    expect(fix!.recordedAt!.toISOString()).toBe("2027-02-05T10:00:00.000Z");
  });

  it("reads Traccar Client 9 JSON and uses the newest of a buffered batch", () => {
    const fix = parseTrackerRequest(q(""), {
      json: {
        device_id: TOKEN,
        location: [
          { timestamp: "2027-02-05T09:59:00Z", coords: { latitude: 30.0, longitude: 31.0 } },
          {
            timestamp: "2027-02-05T10:00:00Z",
            coords: { latitude: 30.2, longitude: 31.5, speed: 12.5, heading: -1, accuracy: 6 },
            battery: { level: 0.42, is_charging: false },
          },
        ],
      },
    });
    expect(fix).toMatchObject({ lat: 30.2, lng: 31.5, speedMps: 12.5, heading: null, accuracy: 6, battery: 42 });
  });

  it("rejects requests without a usable token or position", () => {
    expect(parseTrackerRequest(q("id=short&lat=30&lon=31"), {})).toBeNull();
    expect(parseTrackerRequest(q(`id=${TOKEN}&lat=0&lon=0`), {})).toBeNull();
    expect(parseTrackerRequest(q(`id=${TOKEN}&lat=95&lon=31`), {})).toBeNull();
    expect(parseTrackerRequest(q(`id=bad%20token%20with%20spaces&lat=30&lon=31`), {})).toBeNull();
    expect(parseTrackerRequest(q(""), { json: { device_id: TOKEN, location: {} } })).toBeNull();
    expect(parseTrackerRequest(q(""), { json: "nope" })).toBeNull();
  });

  it("parses times", () => {
    expect(parseTrackerTime("1770280000000")?.toISOString()).toBe("2026-02-05T08:26:40.000Z");
    expect(parseTrackerTime("garbage")).toBeNull();
    expect(parseTrackerTime(undefined)).toBeNull();
  });

  it("builds the Traccar Client setup link", () => {
    const link = traccarSetupLink("https://bousla-summit.vercel.app/api/track", TOKEN);
    expect(link.startsWith("org.traccar.client://config?")).toBe(true);
    const params = new URL(link.replace("org.traccar.client://config", "https://x/config")).searchParams;
    expect(params.get("url")).toBe("https://bousla-summit.vercel.app/api/track");
    expect(params.get("id")).toBe(TOKEN);
    expect(params.get("interval")).toBe("10");
  });
});
