import { describe, expect, it } from "vitest";
import {
  busProgress,
  busRiders,
  distanceMeters,
  formatCoordinates,
  nextStop,
  parseCoordinates,
  signalState,
  tripState,
} from "@/lib/bus-tracking";
import { busPingSchema, busSchema, pointLocationSchema } from "@/lib/validation";

describe("parseCoordinates", () => {
  it.each([
    ["30.0444, 31.2357", { lat: 30.0444, lng: 31.2357 }],
    ["30.0444 31.2357", { lat: 30.0444, lng: 31.2357 }],
    ["https://www.google.com/maps/place/X/@30.0265343,31.6816084,17z/data=!3m1", { lat: 30.0265343, lng: 31.6816084 }],
    ["https://www.google.com/maps/place/X/data=!4m6!3m5!1s0x0:0x0!8m2!3d30.02653!4d31.68161", { lat: 30.02653, lng: 31.68161 }],
    ["https://maps.google.com/?q=30.1,31.4", { lat: 30.1, lng: 31.4 }],
    ["https://www.google.com/maps/search/?api=1&query=30.1%2C31.4", { lat: 30.1, lng: 31.4 }],
    ["https://www.openstreetmap.org/#map=17/30.05/31.33", { lat: 30.05, lng: 31.33 }],
    // What maps.app.goo.gl/zf9Q5XE3RnDrwWG49 redirects to: the pin (!3d/!4d) wins over the view centre (@).
    [
      "https://www.google.com/maps/place/Seven+Stars+Mall/@29.9974391,31.4113303,15z/data=!4m6!3m5!1s0x14583d005db20fc1:0x219f9bd68e808614!8m2!3d30.0044135!4d31.4246679!16s%2Fg%2F11vwf588s7",
      { lat: 30.0044135, lng: 31.4246679 },
    ],
    ["https://www.google.com/maps/search/30.0444,+31.2357?entry=tts", { lat: 30.0444, lng: 31.2357 }],
    ["https://maps.google.com/maps?q=30.1,+31.4", { lat: 30.1, lng: 31.4 }],
    ["https://www.google.com/maps/dir/?api=1&destination=30.1%2C%2031.4", { lat: 30.1, lng: 31.4 }],
    ["Seven Stars Mall\nhttps://www.google.com/maps?q=30.1,31.4", { lat: 30.1, lng: 31.4 }],
    ["https://www.openstreetmap.org/?mlat=30.05&mlon=31.33#map=17/30.05/31.33", { lat: 30.05, lng: 31.33 }],
  ])("reads %s", (input, expected) => {
    expect(parseCoordinates(input)).toEqual(expected);
  });

  it.each(["", "Nasr City", "120, 31", "30, 200", "https://maps.app.goo.gl/abc123"])("rejects %s", (input) => {
    expect(parseCoordinates(input)).toBeNull();
  });

  it("formats round-trippable text", () => {
    expect(parseCoordinates(formatCoordinates({ lat: 30.123456789, lng: 31.5 }))).toEqual({ lat: 30.123457, lng: 31.5 });
    expect(formatCoordinates(null)).toBe("");
  });
});

describe("bus status helpers", () => {
  const now = Date.parse("2027-02-05T10:00:00Z");
  it("signal freshness", () => {
    expect(signalState(null, now)).toBe("none");
    expect(signalState("2027-02-05T09:59:30Z", now)).toBe("live");
    expect(signalState("2027-02-05T09:58:30Z", now)).toBe("delayed");
    expect(signalState("2027-02-05T09:50:00Z", now)).toBe("lost");
  });

  it("trip state", () => {
    expect(tripState({ tripStartedAt: null, tripFinishedAt: null })).toBe("not_started");
    expect(tripState({ tripStartedAt: "x", tripFinishedAt: null })).toBe("on_the_way");
    expect(tripState({ tripStartedAt: "x", tripFinishedAt: "y" })).toBe("arrived");
  });

  it("progress, next stop and riders follow the route order", () => {
    const stops = [
      { position: 2, reachedAt: null, riders: 4 },
      { position: 0, reachedAt: "t", riders: 10 },
      { position: 1, reachedAt: null, riders: 6 },
    ];
    expect(busProgress(stops)).toEqual({ reached: 1, total: 3 });
    expect(nextStop(stops)?.position).toBe(1);
    expect(busRiders(stops)).toBe(20);
    expect(nextStop([{ position: 0, reachedAt: "t" }])).toBeNull();
  });

  it("distance", () => {
    expect(distanceMeters({ lat: 30, lng: 31 }, { lat: 30, lng: 31 })).toBe(0);
    expect(Math.round(distanceMeters({ lat: 30, lng: 31 }, { lat: 30.01, lng: 31 }) / 10) * 10).toBe(1110);
  });
});

describe("bus validation", () => {
  const id = "3b241101-e2bb-4255-8caf-4136c566a962";
  it("bus form", () => {
    const ok = busSchema.safeParse({ name: " Bus  1 ", plate: "", sort_order: "10", moderator_email: "A@Example.com", stops: [id] });
    expect(ok.success && ok.data).toMatchObject({ name: "Bus 1", plate: null, sort_order: 10, moderator_email: "a@example.com" });
    expect(busSchema.safeParse({ name: "B", sort_order: 0, moderator_email: "", stops: [] }).data?.moderator_email).toBeNull();
    expect(busSchema.safeParse({ name: "B", sort_order: 0, stops: [id, id] }).success).toBe(false);
    expect(busSchema.safeParse({ name: "", sort_order: 0, stops: [] }).success).toBe(false);
  });

  it("location updates drop junk optional readings but never bad coordinates", () => {
    const r = busPingSchema.safeParse({ busId: id, lat: 30, lng: 31, accuracy: -5, heading: NaN, speed: null, battery: 0.5 });
    expect(r.success && r.data).toMatchObject({ accuracy: null, heading: null, speed: null, battery: null });
    expect(busPingSchema.safeParse({ busId: id, lat: 91, lng: 31 }).success).toBe(false);
  });

  it("checkpoint location must be both or neither", () => {
    expect(pointLocationSchema.safeParse({ pointId: id, lat: 30, lng: null }).success).toBe(false);
    expect(pointLocationSchema.safeParse({ pointId: id, lat: null, lng: null }).success).toBe(true);
  });
});
