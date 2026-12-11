import { notFound } from "next/navigation";
import { OverviewDashboard } from "@/components/admin/overview-dashboard";
import { Alert } from "@/components/ui/card";
import { GOVERNORATE_CODES, SCHOOL_YEARS, type TicketStatus } from "@/lib/constants";
import { getI18n } from "@/lib/i18n/server";
import { buildInsights, type InsightRow } from "@/lib/insights";

/**
 * DEVELOPMENT-ONLY fixture for the admin overview, rendered with generated
 * sample data so the layout can be tested without a Supabase backend.
 * Returns 404 in production builds. `?state=empty` shows a fresh event.
 */
export default async function AdminPreviewPage(props: PageProps<"/dev/admin-preview">) {
  if (process.env.NODE_ENV === "production") notFound();
  const { locale, t } = await getI18n();
  const { state } = await props.searchParams;
  const empty = state === "empty";
  const now = new Date("2026-12-11T16:30:00.000Z");

  // Deterministic pseudo-random sample.
  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const names = locale === "ar"
    ? ["منى أحمد", "يوسف خالد", "سلمى محمود", "عمر حسن", "ليلى سامي", "كريم عادل", "نور الدين", "هنا مصطفى"]
    : ["Mona Ahmed", "Youssef Khaled", "Salma Mahmoud", "Omar Hassan", "Laila Samy", "Karim Adel", "Nour Eldin", "Hana Mostafa"];
  const schools = ["Seven Pillars International School", "Cairo English School", "El Nasr Girls' College", "Manarat Al Farouk"];
  const govWeights = ["cairo", "cairo", "cairo", "giza", "giza", "alexandria", "qalyubia", "sharqia", "dakahlia", "monufia"];
  const rows: InsightRow[] = empty
    ? []
    : Array.from({ length: 412 }, (_, i) => {
        const daysAgo = Math.floor(Math.pow(rand(), 1.6) * 20);
        const registered = new Date(now.getTime() - daysAgo * 86_400_000 - rand() * 36_000_000);
        const r = rand();
        const status: TicketStatus = r < 0.06 ? "cancelled" : r < 0.08 ? "revoked" : r < 0.2 ? "checked_in" : "active";
        return {
          registration_id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
          full_name: names[i % names.length],
          school_name: schools[i % schools.length],
          school_year: SCHOOL_YEARS[Math.floor(rand() * 4.4)],
          governorate: rand() < 0.08 ? GOVERNORATE_CODES[Math.floor(rand() * GOVERNORATE_CODES.length)] : govWeights[Math.floor(rand() * govWeights.length)],
          ticket_status: status,
          registered_at: registered.toISOString(),
          checked_in_at: status === "checked_in" ? new Date(now.getTime() - rand() * 5_400_000).toISOString() : null,
        };
      });
  const count = (s: TicketStatus) => rows.filter((r) => r.ticket_status === s).length;
  const capacity = 450;
  const allocated = count("active") + count("checked_in");

  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
      <Alert tone="warning" className="mb-8">
        Development preview — generated sample data, not real students.
      </Alert>
      <OverviewDashboard
        t={t}
        locale={locale}
        event={{
          title_en: "Bousla Summit",
          title_ar: "قمة بوصلة",
          starts_at: "2027-01-30T07:00:00.000Z",
          ends_at: "2027-01-30T15:00:00.000Z",
          time_confirmed: true,
        }}
        registration={empty ? { kind: "not_yet", opensAt: "2026-12-15T08:00:00.000Z" } : { kind: "open" }}
        stats={{
          registrations: rows.length,
          active: count("active"),
          checked_in: count("checked_in"),
          cancelled: count("cancelled"),
          revoked: count("revoked"),
          capacity,
          remaining: Math.max(0, capacity - allocated),
          email_failed: empty ? 0 : 3,
        }}
        transport={empty ? null : { needs_transport: 138, own_transport: 201, unanswered: 33, points: {} }}
        insights={buildInsights(rows, now)}
        emailConfigured
        schemaReady
        now={now}
      />
    </div>
  );
}
