import {
  Armchair,
  Bus,
  CalendarDays,
  Download,
  ScanLine,
  Settings,
  Ticket,
  TrendingDown,
  TrendingUp,
  UserCheck,
  Users,
  XCircle,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { AutoRefresh } from "@/components/admin/auto-refresh";
import { Button } from "@/components/ui/button";
import { Alert, Badge, Card } from "@/components/ui/card";
import { GOVERNORATES, SCHOOL_YEAR_LABELS, type Locale } from "@/lib/constants";
import { formatDateTime, formatEventDate, formatEventTime, formatLongDate, formatShortDay } from "@/lib/format";
import { fmt, type Dictionary } from "@/lib/i18n";
import { eventCountdown, type DashboardInsights } from "@/lib/insights";
import type { EventStats, RegistrationState } from "@/lib/services/events";
import type { TransportSummary } from "@/lib/services/transport";
import { cn } from "@/lib/utils";

export interface OverviewDashboardProps {
  t: Dictionary;
  locale: Locale;
  event: { title_en: string; title_ar: string; starts_at: string | null; ends_at: string | null; time_confirmed: boolean };
  registration: RegistrationState;
  stats: EventStats;
  transport: TransportSummary | null;
  insights: DashboardInsights | null;
  emailConfigured: boolean;
  schemaReady: boolean;
  now: Date;
}

const pct = (n: number, d: number) => (d > 0 ? Math.min(100, Math.round((n / d) * 100)) : 0);

function SectionTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
      <h2 className="font-display text-xl font-semibold uppercase tracking-wide">{children}</h2>
      {aside}
    </div>
  );
}

export function OverviewDashboard(props: OverviewDashboardProps) {
  const { t, locale, event, registration, stats, transport, insights, emailConfigured, schemaReady, now } = props;
  const d = t.admin.dashboard;
  const allocated = stats.active + stats.checked_in;
  const capacityPct = pct(allocated, stats.capacity);

  // --- Needs attention ----------------------------------------------------
  const issues: { tone: "warning" | "danger"; text: ReactNode; href?: string }[] = [];
  if (!schemaReady) issues.push({ tone: "warning", text: t.admin.transportPage.schemaMissing });
  if (!emailConfigured) issues.push({ tone: "warning", text: t.admin.emailUnconfigured });
  if (stats.email_failed > 0)
    issues.push({ tone: "danger", text: fmt(d.failedEmails, { count: stats.email_failed }) });
  if (stats.capacity > 0 && stats.remaining <= 0) issues.push({ tone: "danger", text: d.soldOutAlert, href: "/admin/settings" });
  else if (stats.capacity > 0 && capacityPct >= 90)
    issues.push({
      tone: "warning",
      text: fmt(d.almostFull, { remaining: stats.remaining, percent: capacityPct }),
      href: "/admin/settings",
    });

  return (
    <div className="space-y-8">
      <EventStrip t={t} locale={locale} event={event} registration={registration} now={now} />

      <section aria-labelledby="attention-title">
        <h2 id="attention-title" className="sr-only">
          {d.attention}
        </h2>
        {issues.length === 0 ? (
          <Alert tone="success">{d.allClear}</Alert>
        ) : (
          <ul className="space-y-3">
            {issues.map((issue, i) => (
              <li key={i}>
                <Alert tone={issue.tone} title={i === 0 ? d.attention : undefined}>
                  {issue.href ? (
                    <Link href={issue.href} className="underline underline-offset-4 hover:no-underline">
                      {issue.text}
                    </Link>
                  ) : (
                    issue.text
                  )}
                </Alert>
              </li>
            ))}
          </ul>
        )}
      </section>

      <KpiGrid t={t} stats={stats} transport={transport} today={insights?.today ?? null} />

      <div className="grid gap-4 lg:grid-cols-2">
        <ProgressCard
          title={d.capacityTitle}
          icon={Armchair}
          value={capacityPct}
          body={fmt(d.capacityBody, { used: allocated, capacity: stats.capacity })}
          tone={capacityPct >= 100 ? "danger" : capacityPct >= 90 ? "warning" : "brand"}
        />
        <ProgressCard
          title={d.checkinTitle}
          icon={UserCheck}
          value={pct(stats.checked_in, allocated)}
          body={fmt(d.checkinBody, { done: stats.checked_in, total: allocated })}
          tone="success"
          footer={
            insights && insights.lastCheckinAt ? (
              <>
                {fmt(d.checkinsLastHour, { count: insights.checkinsLastHour })} ·{" "}
                {fmt(d.lastCheckin, { time: formatEventTime(insights.lastCheckinAt, locale) ?? "" })}
              </>
            ) : null
          }
        />
      </div>

      {insights ? (
        <>
          <TrendCard t={t} locale={locale} insights={insights} />
          <div className="grid gap-4 lg:grid-cols-2">
            <BreakdownCard
              title={d.byYear}
              emptyText={d.noData}
              rows={insights.byYear.map((r) => ({
                key: r.key,
                label: SCHOOL_YEAR_LABELS[r.key][locale],
                count: r.count,
                href: `/admin/students?year=${r.key}`,
              }))}
            />
            <BreakdownCard
              title={d.byGovernorate}
              emptyText={d.noData}
              rows={[
                ...insights.topGovernorates.map((r) => ({
                  key: r.key,
                  label: GOVERNORATES[r.key as keyof typeof GOVERNORATES]?.[locale] ?? r.key,
                  count: r.count,
                  href: `/admin/students?gov=${r.key}`,
                })),
                ...(insights.otherGovernorates > 0
                  ? [{ key: "_other", label: d.other, count: insights.otherGovernorates, href: undefined }]
                  : []),
              ]}
            />
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <RecentCard
              t={t}
              locale={locale}
              title={d.recentRegistrations}
              items={insights.recentRegistrations}
              emptyText={t.admin.noStudents}
              moreHref="/admin/students"
            />
            <RecentCard
              t={t}
              locale={locale}
              title={d.recentCheckins}
              items={insights.recentCheckins}
              emptyText={d.noCheckins}
              moreHref="/admin/students?checkin=yes"
              showStatus={false}
            />
          </div>
        </>
      ) : (
        <Alert tone="warning">{d.insightsUnavailable}</Alert>
      )}

      <section aria-labelledby="quick-title">
        <SectionTitle>
          <span id="quick-title">{d.quickActions}</span>
        </SectionTitle>
        <div className="flex flex-wrap gap-3">
          <Button asChild variant="dark">
            <Link href="/admin/students">
              <Users aria-hidden />
              {t.admin.students}
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/staff/scan">
              <ScanLine aria-hidden />
              {t.admin.scanner}
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/admin/transport">
              <Bus aria-hidden />
              {t.admin.transport}
            </Link>
          </Button>
          <Button asChild variant="outline">
            <a href="/admin/export">
              <Download aria-hidden />
              {t.admin.exportCsv}
            </a>
          </Button>
        </div>
      </section>

      <AutoRefresh
        labels={{ autoRefresh: d.autoRefresh, refresh: d.refresh, updatedAt: d.updatedAt }}
        renderedAt={now.toISOString()}
        timeText={formatEventTime(now.toISOString(), locale) ?? ""}
      />
    </div>
  );
}

// --- Event strip ------------------------------------------------------------

function EventStrip({
  t,
  locale,
  event,
  registration,
  now,
}: Pick<OverviewDashboardProps, "t" | "locale" | "event" | "registration" | "now">) {
  const d = t.admin.dashboard;
  const countdown = eventCountdown(event.starts_at, event.ends_at, now);
  const countdownText =
    countdown.kind === "unscheduled"
      ? d.unscheduled
      : countdown.kind === "today"
        ? d.today
        : countdown.kind === "live"
          ? d.live
          : countdown.kind === "ended"
            ? d.ended
            : countdown.days === 1
              ? d.tomorrow
              : fmt(d.inDays, { days: countdown.days });

  const reg: { text: string; tone: "active" | "cancelled" | "revoked" | "neutral" } =
    registration.kind === "open"
      ? { text: d.regOpen, tone: "active" }
      : registration.kind === "sold_out"
        ? { text: d.regSoldOut, tone: "revoked" }
        : registration.kind === "not_yet"
          ? { text: fmt(d.regNotYet, { date: formatDateTime(registration.opensAt, locale) }), tone: "neutral" }
          : { text: d.regClosed, tone: "cancelled" };

  return (
    <Card className="flex flex-wrap items-center gap-x-6 gap-y-4 bg-ink p-5 text-paper shadow-brutal-sm sm:p-6">
      <span className="flex size-14 shrink-0 items-center justify-center rounded-full border-2 border-blush bg-violet">
        <CalendarDays aria-hidden className="size-7 text-blush" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-display text-sm uppercase tracking-widest text-blush">{d.eventDate}</p>
        <p className="font-display text-3xl font-bold uppercase leading-tight" data-testid="countdown">
          {countdownText}
        </p>
        <p className="mt-1 text-sm text-paper/80">
          {(locale === "ar" ? event.title_ar : event.title_en) + " · "}
          {event.starts_at
            ? (formatEventDate(event.starts_at, locale, event.time_confirmed) ?? formatLongDate(event.starts_at, locale))
            : d.unscheduled}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Badge tone={reg.tone} className="border-blush text-sm" data-testid="registration-state">
          {reg.text}
        </Badge>
        <Link
          href="/admin/settings"
          className="inline-flex min-h-10 items-center gap-2 rounded-full border-2 border-blush px-4 font-display text-sm font-semibold uppercase tracking-wide text-blush hover:bg-blush hover:text-ink"
        >
          <Settings aria-hidden className="size-4" />
          {d.editSettings}
        </Link>
      </div>
    </Card>
  );
}

// --- KPI cards ----------------------------------------------------------------

function KpiGrid({
  t,
  stats,
  transport,
  today,
}: {
  t: Dictionary;
  stats: EventStats;
  transport: TransportSummary | null;
  today: number | null;
}) {
  const d = t.admin.dashboard;
  const cards: { key: string; label: string; value: ReactNode; icon: LucideIcon; href: string; note?: string }[] = [
    {
      key: "registrations",
      label: t.admin.stats.registrations,
      value: stats.registrations,
      icon: Users,
      href: "/admin/students",
      note: today ? fmt(d.todayDelta, { count: today }) : undefined,
    },
    { key: "active", label: t.admin.stats.active, value: stats.active, icon: Ticket, href: "/admin/students?status=active" },
    {
      key: "checked_in",
      label: t.admin.stats.checked_in,
      value: stats.checked_in,
      icon: UserCheck,
      href: "/admin/students?checkin=yes",
    },
    {
      key: "remaining",
      label: t.admin.stats.remaining,
      value: `${stats.remaining} / ${stats.capacity}`,
      icon: Armchair,
      href: "/admin/settings",
    },
    {
      key: "cancelled",
      label: t.admin.stats.cancelledRevoked,
      value: `${stats.cancelled} / ${stats.revoked}`,
      icon: XCircle,
      href: "/admin/students?status=cancelled",
    },
    {
      key: "transport",
      label: t.admin.transportYes,
      value: transport?.needs_transport ?? 0,
      icon: Bus,
      href: "/admin/students?transport=yes",
    },
  ];
  return (
    <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {cards.map(({ key, label, value, icon: Icon, href, note }) => (
        <li key={key}>
          <Link
            href={href}
            className="group flex h-full items-center gap-4 rounded-[var(--radius-card)] border-brand bg-white p-5 shadow-brutal-sm transition-transform motion-safe:hover:-translate-y-0.5 focus-visible:outline-offset-4"
          >
            <span className="flex size-12 shrink-0 items-center justify-center rounded-full border-2 border-ink bg-blush group-hover:bg-magenta">
              <Icon aria-hidden className="size-6" />
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-semibold uppercase tracking-wide text-ink/70">{label}</span>
              <span className="flex flex-wrap items-baseline gap-x-2">
                <span className="ltr-iso font-display text-4xl font-bold tabular-nums" data-testid={`stat-${key}`}>
                  {value}
                </span>
                {note ? <span className="ltr-iso text-sm font-semibold text-success">{note}</span> : null}
              </span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

// --- Progress -------------------------------------------------------------------

const progressTones = {
  brand: "bg-violet",
  success: "bg-success",
  warning: "bg-amber",
  danger: "bg-danger",
} as const;

function ProgressCard({
  title,
  icon: Icon,
  value,
  body,
  tone,
  footer,
}: {
  title: string;
  icon: LucideIcon;
  value: number;
  body: string;
  tone: keyof typeof progressTones;
  footer?: ReactNode;
}) {
  return (
    <Card className="p-5 shadow-brutal-sm">
      <div className="flex items-center justify-between gap-3">
        <h2 className="inline-flex items-center gap-2 font-display text-lg font-semibold uppercase tracking-wide">
          <Icon aria-hidden className="size-5" />
          {title}
        </h2>
        <span className="ltr-iso font-display text-3xl font-bold tabular-nums">{value}%</span>
      </div>
      <div
        role="progressbar"
        aria-label={title}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value}
        aria-valuetext={body}
        className="mt-3 h-4 overflow-hidden rounded-full border-2 border-ink bg-blush-50"
      >
        <div className={cn("h-full rounded-full", progressTones[tone])} style={{ width: `${value}%` }} />
      </div>
      <p className="mt-2 text-sm text-ink/80">{body}</p>
      {footer ? <p className="mt-1 text-sm text-ink/60">{footer}</p> : null}
    </Card>
  );
}

// --- Trend chart -------------------------------------------------------------------

function TrendCard({ t, locale, insights }: { t: Dictionary; locale: Locale; insights: DashboardInsights }) {
  const d = t.admin.dashboard;
  const max = Math.max(1, ...insights.daily.map((x) => x.count));
  const peakIndex = insights.daily.reduce((best, x, i, arr) => (x.count > arr[best].count ? i : best), 0);
  const lastIndex = insights.daily.length - 1;
  const diff = insights.last7 - insights.prev7;
  const Trend = diff >= 0 ? TrendingUp : TrendingDown;

  return (
    <Card className="p-5 shadow-brutal-sm sm:p-6">
      <SectionTitle
        aside={
          <p className="flex flex-wrap items-center gap-x-3 text-sm">
            <span className="font-semibold">{fmt(d.trendWeek, { count: insights.last7 })}</span>
            <span className={cn("inline-flex items-center gap-1", diff > 0 ? "text-success" : diff < 0 ? "text-danger" : "text-ink/60")}>
              {diff !== 0 ? <Trend aria-hidden className="size-4" /> : null}
              {diff === 0 ? d.trendFlat : fmt(d.trendVsPrev, { sign: diff > 0 ? "+" : "−", diff: Math.abs(diff) })}
            </span>
          </p>
        }
      >
        {d.trendTitle}
      </SectionTitle>

      <div aria-hidden className="relative">
        {insights.daily.every((x) => x.count === 0) ? (
          <p className="absolute inset-0 flex items-center justify-center text-sm text-ink/60">{d.noData}</p>
        ) : null}
        {/* Recessive gridline at the peak value */}
        <div className="pointer-events-none absolute inset-x-0 top-6 border-t border-dashed border-ink/15" />
        <ol className="flex h-48 items-end gap-0.5 border-b-2 border-ink pt-6">
          {insights.daily.map((x, i) => {
            const h = (x.count / max) * 100;
            const label = i === peakIndex || i === lastIndex;
            return (
              <li key={x.day} className="group relative flex h-full flex-1 flex-col items-center justify-end">
                {/* Hit target spans the full column height */}
                <span
                  className={cn(
                    "ltr-iso pointer-events-none absolute -top-1 z-10 whitespace-nowrap rounded-md border-2 border-ink bg-white px-2 py-0.5 text-xs font-semibold shadow-brutal-sm",
                    "invisible opacity-0 group-hover:visible group-hover:opacity-100",
                  )}
                >
                  {formatShortDay(x.day, locale, true)} · {x.count}
                </span>
                {label && x.count > 0 ? (
                  <span className="ltr-iso mb-1 text-xs font-semibold tabular-nums text-ink/80 group-hover:invisible">{x.count}</span>
                ) : null}
                <span
                  className={cn("w-full max-w-10 rounded-t-[4px]", x.count > 0 ? "bg-violet group-hover:bg-indigo" : "bg-transparent")}
                  style={{ height: x.count > 0 ? `max(${h}%, 4px)` : 0 }}
                />
              </li>
            );
          })}
        </ol>
        <div className="mt-2 flex justify-between text-xs text-ink/60">
          <span>{formatShortDay(insights.daily[0].day, locale)}</span>
          <span>{formatShortDay(insights.daily[Math.floor(lastIndex / 2)].day, locale)}</span>
          <span>{d.today}</span>
        </div>
      </div>

      <table className="sr-only">
        <caption>{d.trendTable}</caption>
        <thead>
          <tr>
            <th scope="col">{d.day}</th>
            <th scope="col">{d.count}</th>
          </tr>
        </thead>
        <tbody>
          {insights.daily.map((x) => (
            <tr key={x.day}>
              <th scope="row">{formatShortDay(x.day, locale, true)}</th>
              <td>{x.count}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

// --- Breakdown bars ------------------------------------------------------------------

function BreakdownCard({
  title,
  rows,
  emptyText,
}: {
  title: string;
  rows: { key: string; label: string; count: number; href?: string }[];
  emptyText: string;
}) {
  const total = rows.reduce((s, r) => s + r.count, 0);
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <Card className="p-5 shadow-brutal-sm sm:p-6">
      <SectionTitle>{title}</SectionTitle>
      {total === 0 ? (
        <p className="text-sm text-ink/60">{emptyText}</p>
      ) : (
        <ul className="space-y-3">
          {rows.map((r) => {
            const inner = (
              <>
                <span className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="truncate font-semibold">{r.label}</span>
                  <span className="ltr-iso shrink-0 tabular-nums text-ink/70">
                    {r.count} · {pct(r.count, total)}%
                  </span>
                </span>
                <span className="mt-1 block h-3 overflow-hidden rounded-full bg-blush-50">
                  <span
                    className="block h-full rounded-full bg-violet group-hover:bg-indigo"
                    style={{ width: r.count > 0 ? `max(${(r.count / max) * 100}%, 4px)` : 0 }}
                  />
                </span>
              </>
            );
            return (
              <li key={r.key}>
                {r.href ? (
                  <Link href={r.href} className="group -mx-2 block rounded-lg px-2 py-1 hover:bg-blush-50/70">
                    {inner}
                  </Link>
                ) : (
                  <div className="group -mx-2 px-2 py-1">{inner}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

// --- Recent lists ----------------------------------------------------------------------

function RecentCard({
  t,
  locale,
  title,
  items,
  emptyText,
  moreHref,
  showStatus = true,
}: {
  t: Dictionary;
  locale: Locale;
  title: string;
  items: DashboardInsights["recentRegistrations"];
  emptyText: string;
  moreHref: string;
  showStatus?: boolean;
}) {
  return (
    <Card className="p-5 shadow-brutal-sm sm:p-6">
      <SectionTitle
        aside={
          <Link href={moreHref} className="text-sm font-semibold underline underline-offset-4 hover:no-underline">
            {t.admin.dashboard.viewList}
          </Link>
        }
      >
        {title}
      </SectionTitle>
      {items.length === 0 ? (
        <p className="text-sm text-ink/60">{emptyText}</p>
      ) : (
        <ul className="divide-y divide-ink/10">
          {items.map((item) => (
            <li key={item.registration_id}>
              <Link
                href={`/admin/students/${item.registration_id}`}
                className="-mx-2 flex items-center justify-between gap-3 rounded-lg px-2 py-2.5 hover:bg-blush-50/70"
              >
                <span className="min-w-0">
                  <span className="block truncate font-semibold" dir="auto">
                    {item.full_name}
                  </span>
                  <span className="block truncate text-xs text-ink/60" dir="auto">
                    {item.school_name}
                  </span>
                </span>
                <span className="flex shrink-0 flex-col items-end gap-1">
                  {showStatus ? <Badge tone={item.status}>{t.ticketStatus[item.status]}</Badge> : null}
                  <span className="text-xs text-ink/60">{formatDateTime(item.at, locale)}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
