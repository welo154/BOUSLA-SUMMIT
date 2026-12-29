import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { TicketControls } from "@/components/admin/ticket-controls";
import { StaffBadge } from "@/components/student/staff-badge";
import { TransportPanel } from "@/components/student/transport-panel";
import { adminSetTransportAction } from "@/app/actions/admin";
import { Alert, Badge, Card } from "@/components/ui/card";
import {
  CERTIFICATE_LABELS,
  EDUCATION_LEVEL_LABELS,
  GOVERNORATES,
  HEARD_FROM_LABELS,
  PARENT_INTEREST_LABELS,
  PARENT_RELATION_LABELS,
  SCHOOL_YEAR_LABELS,
} from "@/lib/constants";
import { formatEgp } from "@/lib/pricing";
import { formatDateTime } from "@/lib/format";
import { getI18n } from "@/lib/i18n/server";
import { getStudentDetail, type StudentDetail } from "@/lib/services/admin";
import { DeleteStudent, StudentDetailsCard } from "@/components/admin/student-manage";
import { getEventDays } from "@/lib/services/events";
import { listTransportPoints } from "@/lib/services/transport";
import { requireAdminPage } from "@/lib/services/auth";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function StudentDetailPage(props: PageProps<"/admin/students/[id]">) {
  await requireAdminPage();
  const { id } = await props.params;
  if (!UUID_RE.test(id)) notFound();
  const { locale, t } = await getI18n();
  const events = await getEventDays();
  if (!events.summit && !events.workshop) return <Alert tone="warning">{t.common.notConfigured}</Alert>;
  const data = await getStudentDetail(null, id);
  if (!data) notFound();
  const { detail: s, audit, emails } = data;
  const day = events.workshop?.id === s.event_id ? "workshop" : "summit";
  const allPoints = await listTransportPoints(s.event_id, true);
  const activePoints = allPoints.filter((p) => p.is_active);
  const currentPoint = allPoints.find((p) => p.id === s.transport_point_id) ?? null;
  const isStaff = s.attendee_type === "staff";
  const d = t.admin.detail;
  const c = t.admin.columns;

  const row = (label: string, value: React.ReactNode) => (
    <div className="grid grid-cols-[minmax(0,9rem)_1fr] gap-3 border-b border-ink/10 py-2.5 last:border-0">
      <dt className="text-sm font-semibold text-ink/70">{label}</dt>
      <dd className="min-w-0 [overflow-wrap:anywhere]">{value}</dd>
    </div>
  );

  return (
    <div className="space-y-6">
      <Link href={`/admin/students?day=${day}`} className="inline-flex min-h-11 items-center gap-2 font-display uppercase tracking-wide underline-offset-4 hover:underline">
        <ArrowLeft aria-hidden className="size-5 rtl:rotate-180" />
        {t.admin.students}
      </Link>
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="font-display text-3xl font-bold uppercase" dir="auto">
          {s.full_name}
        </h2>
        <Badge tone={s.ticket_status}>{t.ticketStatus[s.ticket_status]}</Badge>
        <Badge tone="neutral">{t.days[day]}</Badge>
        {s.attendee_type === "parent" ? (
          <span className="rounded-full border-2 border-ink bg-violet px-3 py-0.5 font-display text-xs font-bold uppercase tracking-widest text-blush" data-testid="detail-parent">
            {t.parent.badge}
          </span>
        ) : null}
        {isStaff ? <StaffBadge t={t} /> : null}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <StudentDetailsCard
          t={t}
          locale={locale}
          title={d.registration}
          registrationId={s.registration_id}
          audience={s.attendee_type}
          initial={editValues(s)}
        >
          <dl>
            {row(c.email, <span className="ltr-iso">{s.email}</span>)}
            {row(d.phone, s.phone ? <span className="ltr-iso">{s.phone}</span> : "—")}
            {s.attendee_type === "parent" ? (
              <>
                {s.relation ? row(t.parent.relation, PARENT_RELATION_LABELS[s.relation]?.[locale] ?? s.relation) : null}
                {row(t.parent.childName, <span dir="auto">{s.child_name ?? "—"}</span>)}
                {s.child_school ? row(t.parent.childSchool, <span dir="auto">{s.child_school}</span>) : null}
                {s.child_grade ? row(t.parent.childGrade, SCHOOL_YEAR_LABELS[s.child_grade]?.[locale] ?? s.child_grade) : null}
                {s.occupation ? row(t.parent.occupation, <span dir="auto">{s.occupation}</span>) : null}
                {s.education_level ? row(t.parent.educationLevel, EDUCATION_LEVEL_LABELS[s.education_level]?.[locale]) : null}
                {s.heard_from ? row(t.parent.heardFrom, HEARD_FROM_LABELS[s.heard_from]?.[locale]) : null}
                {s.interests && s.interests.length > 0
                  ? row(t.parent.interests, s.interests.map((i) => PARENT_INTEREST_LABELS[i]?.[locale] ?? i).join(" · "))
                  : null}
              </>
            ) : isStaff ? null : (
              <>
                {row(c.school, <span dir="auto">{s.school_name}</span>)}
                {row(c.year, s.school_year ? SCHOOL_YEAR_LABELS[s.school_year]?.[locale] : "—")}
              </>
            )}
            {s.certificate_type ? row(c.certificate, CERTIFICATE_LABELS[s.certificate_type]?.[locale]) : null}
            {s.faculty_name_en ? row(c.faculty, <span dir="auto">{locale === "ar" ? s.faculty_name_ar : s.faculty_name_en}</span>) : null}
            {s.governorate ? row(c.governorate, GOVERNORATES[s.governorate]?.[locale] ?? s.governorate) : null}
            {isStaff ? null : row(d.marketing, s.marketing_opt_in ? d.yes : d.no)}
            {row(c.registered, formatDateTime(s.registered_at, locale))}
          </dl>
        </StudentDetailsCard>
        <Card className="p-5 shadow-brutal-sm">
          <h3 className="mb-2 font-display text-xl font-bold uppercase">{d.ticket}</h3>
          <dl>
            {row(c.reference, <span className="ltr-iso font-mono font-bold">{s.reference}</span>)}
            {row(c.status, t.ticketStatus[s.ticket_status])}
            {s.status_reason ? row(d.statusReason, s.status_reason) : null}
            {s.order_status
              ? row(
                  c.payment,
                  <span>
                    {t.payment.statuses[s.order_status]}
                    {s.amount_egp ? ` · ${formatEgp(s.amount_egp, locale)}` : ""}
                  </span>,
                )
              : null}
            {row(c.checkedIn, s.checked_in_at ? `${formatDateTime(s.checked_in_at, locale)} (${s.checkin_method})` : "—")}
          </dl>
          <div className="mt-5">
            <TicketControls t={t} ticketId={s.ticket_id} status={s.ticket_status} />
          </div>
        </Card>
      </div>

      {allPoints.length > 0 || s.needs_transport !== null ? (
        <Card className="p-5 shadow-brutal-sm">
          <h3 className="mb-3 font-display text-xl font-bold uppercase">{d.transport}</h3>
          {isStaff ? <p className="mb-3 text-sm text-ink/70">{t.staffTicket.transportNote}</p> : null}
          <TransportPanel
            t={t}
            locale={locale}
            points={activePoints}
            needsTransport={s.needs_transport}
            currentPoint={currentPoint}
            locked={false}
            save={adminSetTransportAction.bind(null, s.registration_id)}
            variant="plain"
          />
        </Card>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="p-5 shadow-brutal-sm">
          <h3 className="mb-3 font-display text-xl font-bold uppercase">{d.history}</h3>
          {audit.length === 0 ? (
            <p className="text-sm text-ink/60">{t.admin.auditPage.empty}</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {audit.map((a) => (
                <li key={a.id} className="rounded-lg border border-ink/15 p-2.5">
                  <span className="font-mono font-semibold">{a.action}</span> · {formatDateTime(a.created_at, locale)}
                  <div className="ltr-iso text-xs text-ink/60">{a.actor_email ?? "—"}</div>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card className="p-5 shadow-brutal-sm">
          <h3 className="mb-3 font-display text-xl font-bold uppercase">{d.emails}</h3>
          <ul className="space-y-2 text-sm">
            {emails.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-ink/15 p-2.5">
                <span>
                  {e.kind} · {formatDateTime(e.created_at, locale)}
                </span>
                <Badge tone={e.status === "sent" ? "active" : e.status === "failed" ? "revoked" : "neutral"}>
                  {e.status} ({e.attempts})
                </Badge>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <DeleteStudent
        t={t}
        registrationId={s.registration_id}
        name={s.full_name}
        email={s.email}
        audience={s.attendee_type}
        backHref={`/admin/students?day=${day}`}
      />
    </div>
  );
}

/** The edit form's starting values (empty strings for unanswered questions). */
function editValues(s: StudentDetail) {
  return {
    email: s.email,
    fullName: s.full_name,
    phone: s.phone ?? "",
    governorate: s.governorate ?? "",
    marketingOptIn: s.marketing_opt_in,
    schoolName: s.school_name ?? "",
    schoolYear: s.school_year ?? "",
    certificateType: s.certificate_type ?? "",
    relation: s.relation ?? "",
    childName: s.child_name ?? "",
    childSchool: s.child_school ?? "",
    childGrade: s.child_grade ?? "",
    occupation: s.occupation ?? "",
    educationLevel: s.education_level ?? "",
    heardFrom: s.heard_from ?? "",
    interests: s.interests ?? [],
  };
}
