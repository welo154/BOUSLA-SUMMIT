import type { BusBoard, BusView } from "./bus-tracking";
import { venueLocation } from "./venue";

/**
 * Sample buses for the development previews (/dev/bus-preview,
 * /dev/buses-preview) and their Playwright tests. Not used in production.
 */
export function sampleBoard(now: number = Date.now()): BusBoard {
  const ago = (s: number) => new Date(now - s * 1000).toISOString();
  const pt = (id: string, position: number, name_en: string, name_ar: string, lat: number | null, lng: number | null, pickupTime: string | null, reachedAt: string | null, riders: number) => ({
    pointId: id,
    position,
    name_en,
    name_ar,
    pickupTime,
    location: lat != null && lng != null ? { lat, lng } : null,
    reachedAt,
    riders,
  });
  const buses: BusView[] = [
    {
      id: "00000000-0000-4000-8000-000000000001",
      name: "Bus 1",
      plate: "ق ب ص 1234",
      sortOrder: 10,
      moderatorEmail: "moderator1@example.com",
      tripStartedAt: ago(1800),
      tripFinishedAt: null,
      position: { lat: 30.0815, lng: 31.3288, accuracyM: 9, headingDeg: 170, speedMps: 11, seenAt: ago(6) },
      battery: 64,
      source: "app",
      trackerLinkedAt: ago(3600),
      stops: [
        pt("00000000-0000-4000-8000-0000000000a1", 0, "Heliopolis", "مصر الجديدة", 30.0917, 31.3225, "12:00:00", ago(900), 14),
        pt("00000000-0000-4000-8000-0000000000a2", 1, "Nasr City", "مدينة نصر", 30.0561, 31.3301, "12:30:00", null, 18),
        pt("00000000-0000-4000-8000-0000000000a3", 2, "First Settlement", "التجمع الأول", null, null, "13:00:00", null, 9),
      ],
      trail: [
        [30.0917, 31.3225],
        [30.0889, 31.3249],
        [30.0851, 31.3266],
        [30.0815, 31.3288],
      ],
    },
    {
      id: "00000000-0000-4000-8000-000000000002",
      name: "Bus 2",
      plate: null,
      sortOrder: 20,
      moderatorEmail: "moderator2@example.com",
      tripStartedAt: ago(2400),
      tripFinishedAt: null,
      position: { lat: 30.0412, lng: 31.4721, accuracyM: 45, headingDeg: null, speedMps: null, seenAt: ago(420) },
      battery: 15,
      source: "web",
      trackerLinkedAt: null,
      stops: [
        pt("00000000-0000-4000-8000-0000000000b1", 0, "Fifth Settlement", "التجمع الخامس", 30.0074, 31.4913, "12:15:00", ago(1500), 21),
        pt("00000000-0000-4000-8000-0000000000b2", 1, "Madinaty", "مدينتي", 30.107, 31.6388, "13:00:00", null, 12),
      ],
      trail: [
        [30.0074, 31.4913],
        [30.0251, 31.4829],
        [30.0412, 31.4721],
      ],
    },
    {
      id: "00000000-0000-4000-8000-000000000003",
      name: "Bus 3",
      plate: "س ط ع 778",
      sortOrder: 30,
      moderatorEmail: null,
      tripStartedAt: null,
      tripFinishedAt: null,
      position: null,
      battery: null,
      source: null,
      trackerLinkedAt: null,
      stops: [pt("00000000-0000-4000-8000-0000000000c1", 0, "Maadi", "المعادي", 29.9602, 31.2569, "11:45:00", null, 11)],
      trail: [],
    },
  ];
  return {
    generatedAt: new Date(now).toISOString(),
    destination: { lat: venueLocation.lat, lng: venueLocation.lng, name_en: "Seven Pillars International School", name_ar: "مدرسة سفن بيلارز الدولية" },
    buses,
  };
}
