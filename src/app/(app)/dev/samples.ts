import type { FacultyOption, PickupOption } from "@/components/student/booking-form";
import type { TicketPackage } from "@/lib/pricing";

/** Sample data shared by the development-only booking previews. */
export const SAMPLE_POINTS: PickupOption[] = [
  ["First Settlement", "التجمع الأول"],
  ["Fifth Settlement", "التجمع الخامس"],
  ["Madinaty", "مدينتي"],
  ["El Shorouk", "الشروق"],
  ["El Obour", "العبور"],
  ["Nasr City", "مدينة نصر"],
  ["Heliopolis", "مصر الجديدة"],
  ["Maadi", "المعادي"],
].map(([name_en, name_ar], i) => ({
  id: `00000000-0000-4000-8000-00000000000${i + 1}`,
  name_en,
  name_ar,
  details_en: name_en === "Nasr City" ? "In front of City Stars, Gate 1" : null,
  details_ar: name_en === "Nasr City" ? "أمام سيتي ستارز، بوابة 1" : null,
  pickup_time: name_en === "Nasr City" ? "07:30:00" : null,
  // Set in Admin → Buses: students get a Google Maps link to it.
  latitude: name_en === "Nasr City" ? 30.0729 : null,
  longitude: name_en === "Nasr City" ? 31.3459 : null,
  // Seat limits: Maadi is full, Heliopolis nearly.
  seatsLeft: name_en === "Maadi" ? 0 : name_en === "Heliopolis" ? 3 : null,
}));

export const SAMPLE_PACKAGES: TicketPackage[] = (
  [
    ["summit", 1, 0, 0, 0, 100],
    ["summit_bus", 1, 1, 0, 0, 150],
    ["workshop", 0, 0, 1, 0, 250],
    ["workshop_bus", 0, 0, 1, 1, 300],
    ["both", 1, 0, 1, 0, 300],
    ["both_summit_bus", 1, 1, 1, 0, 350],
    ["both_workshop_bus", 1, 0, 1, 1, 350],
    ["both_buses", 1, 1, 1, 1, 400],
  ] as const
).map(([code, s, sb, w, wb, price_egp]) => ({
  code,
  includes_summit: !!s,
  summit_bus: !!sb,
  includes_workshop: !!w,
  workshop_bus: !!wb,
  price_egp,
}));

export const SAMPLE_FACULTIES: FacultyOption[] = [
  ["Engineering", ["Mechatronics", "Civil Engineering"], 12],
  ["Computer Science", ["Software Engineering", "AI & Robotics"], null],
  ["Business", ["Marketing", "Finance"], 0],
].map(([name, specialisations, seatsLeft], i) => ({
  id: `00000000-0000-4000-9000-00000000000${i + 1}`,
  name: name as string,
  description: null,
  specialisations: specialisations as string[],
  seatsLeft: seatsLeft as number | null,
}));
