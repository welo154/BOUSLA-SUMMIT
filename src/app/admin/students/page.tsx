import { BadgeCheck, ChevronLeft, ChevronRight, Download, Search, UserPlus } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Alert, Badge, Card } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/form-controls";
import { CERTIFICATE_LABELS, GOVERNORATES, PARENT_RELATION_LABELS, SCHOOL_YEAR_LABELS, SCHOOL_YEARS, TICKET_STATUSES } from "@/lib/constants";
import { formatDateTime } from "@/lib/format";
import { fmt } from "@/lib/i18n";
import { getI18n } from "@/lib/i18n/server";
import { listStudents } from "@/lib/services/admin";
import { StaffBadge } from "@/components/student/staff-badge";
import { DayTabs } from "@/components/admin/day-tabs";
import { formatEgp } from "@/lib/pricing";
import { resolveAdminDay } from "@/lib/services/admin-day";
import { listTransportPoints } from "@/lib/services/transport";
import { pointName } from "@/lib/transport";
import { studentFilterSchema } from "@/lib/validation";
import { requireAdminPage } from "@/lib/services/auth";

function qs(params: Record<string, string | number | undefined>) {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") s.set(k, String(v));
  const str = s.toString();
  return str ? `?${str}` : "";
}

export default async function StudentsPage(props: PageProps<"/admin/students">) {
  await requireAdminPage();
  const { locale, t } = await getI18n();
  const filters = studentFilterSchema.parse(await props.searchParams);
  const sel = await resolveAdminDay(filters.day);
  if (!sel) return <Alert tone="warning">{t.common.notConfigured}</Alert>;
  const { event, day } = sel;
  const [{ rows, total, pages }, points] = await Promise.all([listStudents(event.id, filters), listTransportPoints(event.id, true)]);
  const base = {
    day: sel.available.length > 1 ? day : undefined,
    q: filters.q,
    status: filters.status,
    year: filters.year,
    type: filters.type,
    gov: filters.gov,
    checkin: filters.checkin,
    transport: filters.transport,
  };
  const transportLabel = (r: (typeof rows)[number]) =>
    r.needs_transport === null
      ? "—"
      : r.needs_transport
        ? (locale === "ar" ? r.transport_name_ar : r.transport_name_en) ?? "—"
        : t.admin.transportNo;
  const hasFilters = Object.entries(base).some(([k, v]) => k !== "day" && Boolean(v));
  const isWorkshop = day === "workshop";
  const paymentLabel = (r: (typeof rows)[number]) =>
    r.order_status ? `${t.payment.statuses[r.order_status]}${r.amount_egp ? ` · ${formatEgp(r.amount_egp, locale)}` : ""}` : "—";
  const c = t.admin.columns;
  const isSummit = day === "summit";
  // Parents have no school: show who they come for instead. Staff have none either.
  const schoolCell = (r: (typeof rows)[number]) =>
    r.attendee_type === "parent" ? (r.child_name ? fmt(t.parent.parentOf, { name: r.child_name }) : "—") : (r.school_name ?? "—");
  const yearCell = (r: (typeof rows)[number]) =>
    r.attendee_type === "parent"
      ? r.relation
        ? PARENT_RELATION_LABELS[r.relation][locale]
        : t.parent.badge
      : r.school_year
        ? SCHOOL_YEAR_LABELS[r.school_year]?.[locale]
        : "—";
  const parentBadge = (
    <span className="ms-2 inline-block rounded-full border-2 border-ink bg-violet px-2 py-px align-middle font-display text-[10px] font-bold uppercase tracking-widest text-blush">
      {t.parent.badge}
    </span>
  );

  const typeBadge = (r: (typeof rows)[number]) =>
    r.attendee_type === "parent" ? parentBadge : r.attendee_type === "staff" ? <StaffBadge t={t} className="ms-2 px-2 py-px align-middle text-[10px]" /> : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <DayTabs t={t} path="/admin/students" current={day} available={sel.available} />
        <div className="ms-auto flex flex-wrap gap-2">
          {isWorkshop ? (
            <Button asChild size="sm" variant="outline">
              <Link href="/admin/students/new?as=staff" data-testid="add-staff-ticket">
                <BadgeCheck aria-hidden />
                {t.staffTicket.add}
              </Link>
            </Button>
          ) : null}
          <Button asChild size="sm" variant="dark">
            <Link href="/admin/students/new" data-testid="add-student">
              <UserPlus aria-hidden />
              {t.admin.add.button}
            </Link>
          </Button>
        </div>
      </div>
      <form method="get" className="rounded-[var(--radius-card)] border-2 border-ink bg-white p-4" role="search">
        {base.day ? <input type="hidden" name="day" value={base.day} /> : null}
        <div className="grid gap-3 md:grid-cols-3 xl:grid-cols-[2fr_repeat(6,1fr)]">
          <label className="relative block">
            <span className="sr-only">{t.admin.search}</span>
            <Search aria-hidden className="pointer-events-none absolute start-3 top-3.5 size-5 text-ink/50" />
            <Input name="q" defaultValue={filters.q} placeholder={t.admin.search} className="ps-10 shadow-none" />
          </label>
          <Select name="status" defaultValue={filters.status ?? ""} aria-label={c.status} className="shadow-none">
            <option value="">{t.admin.allStatuses}</option>
            {TICKET_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t.ticketStatus[s]}
              </option>
            ))}
          </Select>
          {/* Parents come to the summit only, staff tickets are for the workshop only. */}
          <Select name="type" defaultValue={filters.type ?? ""} aria-label={isSummit ? t.admin.attendeeType : t.staffTicket.attendeeType} className="shadow-none" data-testid="filter-type">
            <option value="">{isSummit ? t.admin.allAttendees : t.staffTicket.allAttendees}</option>
            <option value="student">{t.admin.onlyStudents}</option>
            {isSummit ? <option value="parent">{t.admin.onlyParents}</option> : <option value="staff">{t.staffTicket.onlyStaff}</option>}
          </Select>
          <Select name="year" defaultValue={filters.year ?? ""} aria-label={c.year} className="shadow-none">
            <option value="">{t.admin.allYears}</option>
            {SCHOOL_YEARS.map((y) => (
              <option key={y} value={y}>
                {SCHOOL_YEAR_LABELS[y][locale]}
              </option>
            ))}
          </Select>
          <Select name="gov" defaultValue={filters.gov ?? ""} aria-label={c.governorate} className="shadow-none">
            <option value="">{t.admin.allGovernorates}</option>
            {Object.entries(GOVERNORATES).map(([code, l]) => (
              <option key={code} value={code}>
                {l[locale]}
              </option>
            ))}
          </Select>
          <Select name="checkin" defaultValue={filters.checkin ?? ""} aria-label={c.checkedIn} className="shadow-none">
            <option value="">{t.admin.anyCheckin}</option>
            <option value="yes">{t.admin.checkedInYes}</option>
            <option value="no">{t.admin.checkedInNo}</option>
          </Select>
          <Select name="transport" defaultValue={filters.transport ?? ""} aria-label={c.transport} className="shadow-none">
            <option value="">{t.admin.allTransport}</option>
            <option value="yes">{t.admin.transportYes}</option>
            <option value="no">{t.admin.transportNo}</option>
            <option value="none">{t.admin.transportNone}</option>
            {points.length > 0 ? (
              <optgroup label={t.transport.pickupPoint}>
                {points.map((p) => (
                  <option key={p.id} value={p.id}>
                    {pointName(p, locale)}
                  </option>
                ))}
              </optgroup>
            ) : null}
          </Select>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button type="submit" size="sm" variant="dark">
            {t.admin.apply}
          </Button>
          {hasFilters ? (
            <Button asChild size="sm" variant="ghost">
              <Link href={`/admin/students${qs({ day: base.day })}`}>{t.admin.reset}</Link>
            </Button>
          ) : null}
          <span className="ms-auto text-sm text-ink/70" aria-live="polite">
            {fmt(t.admin.total, { count: total })}
          </span>
          <Button asChild size="sm" variant="outline">
            <a href={`/admin/export${qs(base)}`}>
              <Download aria-hidden />
              {t.admin.exportCsv}
            </a>
          </Button>
        </div>
      </form>

      {rows.length === 0 ? (
        <Card className="p-8 text-center shadow-brutal-sm">
          <p className="font-display text-xl uppercase">{hasFilters ? t.admin.noResults : t.admin.noStudents}</p>
        </Card>
      ) : (
        <>
          {/* Desktop: table inside a controlled scroll region */}
          <div className="hidden overflow-x-auto rounded-[var(--radius-card)] border-2 border-ink bg-white md:block" tabIndex={0} aria-label={t.admin.students}>
            <table className="w-full min-w-[1180px] text-sm">
              <thead className="bg-blush-50 text-start font-display uppercase tracking-wide">
                <tr>
                  {[c.name, c.school, c.year, ...(isWorkshop ? [c.faculty] : [c.governorate]), c.transport, c.payment, c.reference, c.status, c.registered].map((h) => (
                    <th key={h} scope="col" className="border-b-2 border-ink px-4 py-3 text-start font-medium">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.registration_id} className="border-b border-ink/10 last:border-0 hover:bg-blush-50/60">
                    <td className="px-4 py-3">
                      <Link href={`/admin/students/${r.registration_id}`} className="font-semibold underline-offset-4 hover:underline" dir="auto">
                        {r.full_name}
                      </Link>
                      {typeBadge(r)}
                      <div className="ltr-iso text-xs text-ink/60">{r.email}</div>
                    </td>
                    <td className="px-4 py-3" dir="auto">
                      {schoolCell(r)}
                    </td>
                    <td className="px-4 py-3">
                      {yearCell(r)}
                      {r.certificate_type ? <div className="text-xs text-ink/60">{CERTIFICATE_LABELS[r.certificate_type]?.[locale]}</div> : null}
                    </td>
                    {isWorkshop ? (
                      <td className="px-4 py-3" dir="auto">
                        {(locale === "ar" ? r.faculty_name_ar : r.faculty_name_en) ?? "—"}
                      </td>
                    ) : (
                      <td className="px-4 py-3">{r.governorate ? (GOVERNORATES[r.governorate]?.[locale] ?? r.governorate) : "—"}</td>
                    )}
                    <td className="px-4 py-3" dir="auto">
                      {transportLabel(r)}
                    </td>
                    <td className="px-4 py-3">{paymentLabel(r)}</td>
                    <td className="ltr-iso px-4 py-3 font-mono">{r.reference}</td>
                    <td className="px-4 py-3">
                      <Badge tone={r.ticket_status}>{t.ticketStatus[r.ticket_status]}</Badge>
                    </td>
                    <td className="px-4 py-3 text-ink/70">{formatDateTime(r.registered_at, locale)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile: cards */}
          <ul className="space-y-3 md:hidden">
            {rows.map((r) => (
              <li key={r.registration_id}>
                <Link href={`/admin/students/${r.registration_id}`} className="block rounded-2xl border-2 border-ink bg-white p-4 active:bg-blush-50">
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-semibold" dir="auto">
                      {r.full_name}
                      {typeBadge(r)}
                    </span>
                    <Badge tone={r.ticket_status}>{t.ticketStatus[r.ticket_status]}</Badge>
                  </div>
                  <p className="ltr-iso mt-1 text-xs text-ink/60">{r.email}</p>
                  {r.attendee_type === "staff" ? null : (
                    <p className="mt-2 text-sm" dir="auto">
                      {schoolCell(r)} · {yearCell(r)}
                    </p>
                  )}
                  {isWorkshop && r.faculty_name_en ? (
                    <p className="mt-1 text-sm" dir="auto">
                      {c.faculty}: {locale === "ar" ? r.faculty_name_ar : r.faculty_name_en}
                    </p>
                  ) : null}
                  {r.order_status ? (
                    <p className="mt-1 text-sm">
                      {c.payment}: {paymentLabel(r)}
                    </p>
                  ) : null}
                  {r.needs_transport !== null ? (
                    <p className="mt-1 text-sm" dir="auto">
                      {c.transport}: {transportLabel(r)}
                    </p>
                  ) : null}
                  <p className="ltr-iso mt-1 font-mono text-sm">{r.reference}</p>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}

      {pages > 1 ? (
        <nav aria-label="Pagination" className="flex items-center justify-between gap-3">
          {filters.page > 1 ? (
            <Button asChild size="sm" variant="outline">
              <Link href={`/admin/students${qs({ ...base, page: filters.page - 1 })}`} rel="prev">
                <ChevronLeft aria-hidden className="rtl:rotate-180" />
                {t.admin.prev}
              </Link>
            </Button>
          ) : (
            <span />
          )}
          <span className="text-sm">{fmt(t.admin.page, { page: filters.page, pages })}</span>
          {filters.page < pages ? (
            <Button asChild size="sm" variant="outline">
              <Link href={`/admin/students${qs({ ...base, page: filters.page + 1 })}`} rel="next">
                {t.admin.next}
                <ChevronRight aria-hidden className="rtl:rotate-180" />
              </Link>
            </Button>
          ) : (
            <span />
          )}
        </nav>
      ) : null}
    </div>
  );
}
