"use client";

import { Bus, Check, Copy, KeyRound, ReceiptText, ScanLine, ShieldCheck, UserMinus, UserPlus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useSyncExternalStore, useTransition } from "react";
import { resetStaffPasswordAction, saveStaffAction, type AdminActionState } from "@/app/actions/admin";
import { Button } from "@/components/ui/button";
import { Alert, Badge, Card } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Field, Input, Select } from "@/components/ui/form-controls";
import type { Day } from "@/lib/constants";
import { fmt, type Dictionary } from "@/lib/i18n";
import type { StaffPermission } from "@/lib/staff-permissions";
import { cn } from "@/lib/utils";
import { outcomeMessage } from "./ticket-controls";

export interface StaffRow {
  userId: string;
  email: string;
  permissions: StaffPermission[];
  /** Buses they moderate, at most one per day. */
  busIds: string[];
  lastSignInText: string | null;
}

export interface BusChoice {
  id: string;
  name: string;
  plate: string | null;
  day: Day;
  moderatorId: string | null;
  moderatorEmail: string | null;
}

/** What a person may do: the three permissions plus the buses they moderate. */
export interface TeamValue {
  permissions: StaffPermission[];
  moderator: boolean;
  busIds: string[];
}

const noSubscribe = () => () => {};

const ORDER: StaffPermission[] = ["staff", "approver", "admin"];
const ICONS = { staff: ScanLine, approver: ReceiptText, admin: ShieldCheck } as const;
const DAY_ORDER: Day[] = ["workshop", "summit"];

/** Needs at least one job, and a bus moderator needs a bus. */
export function teamValueProblem(v: TeamValue): "pick_one" | "pick_bus" | null {
  if (v.moderator && v.busIds.length === 0) return "pick_bus";
  if (v.permissions.length === 0 && !v.moderator) return "pick_one";
  return null;
}

const sameValue = (a: TeamValue, b: TeamValue) =>
  a.permissions.join() === b.permissions.join() && a.moderator === b.moderator && [...a.busIds].sort().join() === [...b.busIds].sort().join();

const checkboxClass =
  "checkbox-brand mt-0.5 size-6 shrink-0 cursor-pointer appearance-none rounded-md border-brand bg-white shadow-brutal-sm focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-tangerine/50";

function busLabel(t: Dictionary, b: BusChoice, selfId: string | null) {
  const base = b.plate ? `${b.name} · ${b.plate}` : b.name;
  return b.moderatorEmail && b.moderatorId !== selfId ? `${base} — ${fmt(t.admin.staffPage.busTaken, { email: b.moderatorEmail })}` : base;
}

/**
 * Toggle cards for the jobs. Admin covers scanning and payments; Bus
 * moderator opens a bus picker for each day that has buses.
 */
function PermissionPicker({
  t,
  value,
  onChange,
  idPrefix,
  buses,
  userId = null,
  lockAdmin = false,
  compact = false,
}: {
  t: Dictionary;
  value: TeamValue;
  onChange: (next: TeamValue) => void;
  idPrefix: string;
  buses: BusChoice[];
  /** The person being edited, so their own current bus isn't shown as taken. */
  userId?: string | null;
  lockAdmin?: boolean;
  compact?: boolean;
}) {
  const s = t.admin.staffPage;
  const isAdmin = value.permissions.includes("admin");
  const toggle = (p: StaffPermission) =>
    onChange({
      ...value,
      permissions: value.permissions.includes(p) ? value.permissions.filter((v) => v !== p) : ORDER.filter((o) => o === p || value.permissions.includes(o)),
    });
  const days = DAY_ORDER.filter((d) => buses.some((b) => b.day === d));
  const busFor = (d: Day) => value.busIds.find((id) => buses.find((b) => b.id === id)?.day === d) ?? "";
  const setBus = (d: Day, id: string) => {
    const others = value.busIds.filter((x) => buses.find((b) => b.id === x)?.day !== d);
    onChange({ ...value, busIds: id ? [...others, id] : others });
  };

  const card = (key: string, checked: boolean, onToggle: () => void, Icon: typeof Bus, title: string, hint: string, extra?: { covered?: boolean; disabled?: boolean }) => (
    <label
      key={key}
      htmlFor={`${idPrefix}-${key}`}
      className={cn(
        "flex cursor-pointer items-start gap-3 rounded-xl border-2 border-ink p-3 transition-colors",
        checked ? "bg-lavender/60" : extra?.covered ? "bg-blush-50" : "bg-white hover:bg-blush-50",
        extra?.disabled && "cursor-not-allowed opacity-70",
      )}
    >
      <input id={`${idPrefix}-${key}`} type="checkbox" className={checkboxClass} checked={checked} disabled={extra?.disabled} onChange={onToggle} />
      <span className="min-w-0">
        <span className="flex items-center gap-1.5 font-display text-base font-semibold uppercase tracking-wide">
          <Icon aria-hidden className="size-5" />
          {title}
        </span>
        {!compact ? <span className="mt-0.5 block text-sm text-ink/75">{hint}</span> : null}
        {extra?.covered && !checked ? <span className="mt-0.5 block text-xs text-ink/60">{s.coveredByAdmin}</span> : null}
      </span>
    </label>
  );

  return (
    <fieldset>
      <legend className={cn("mb-2 font-display text-base font-medium uppercase tracking-wide", compact && "sr-only")}>{s.permissions}</legend>
      <div className={cn("grid gap-2 sm:grid-cols-2", compact ? "lg:grid-cols-4" : "sm:gap-3 lg:grid-cols-4")}>
        {ORDER.map((p) =>
          card(p, value.permissions.includes(p), () => toggle(p), ICONS[p], s.perm[p], s.permHint[p], {
            covered: p !== "admin" && isAdmin,
            disabled: p === "admin" && lockAdmin,
          }),
        )}
        {card(
          "bus_moderator",
          value.moderator,
          () => onChange(value.moderator ? { ...value, moderator: false, busIds: [] } : { ...value, moderator: true }),
          Bus,
          s.perm.bus_moderator,
          s.permHint.bus_moderator,
        )}
      </div>
      {value.moderator ? (
        <div className="mt-3 rounded-xl border-2 border-dashed border-ink/40 bg-white p-3">
          {days.length === 0 ? (
            <p className="text-sm text-ink/80">
              {s.noBuses}{" "}
              <Link href="/admin/buses" className="font-semibold underline">
                {t.admin.buses}
              </Link>
            </p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {days.map((d) => (
                <Field key={d} id={`${idPrefix}-bus-${d}`} label={fmt(s.busForDay, { day: t.days[d] })}>
                  <Select id={`${idPrefix}-bus-${d}`} value={busFor(d)} onChange={(e) => setBus(d, e.target.value)} className="shadow-none">
                    <option value="">{s.noBusThatDay}</option>
                    {buses
                      .filter((b) => b.day === d)
                      .map((b) => (
                        <option key={b.id} value={b.id}>
                          {busLabel(t, b, userId)}
                        </option>
                      ))}
                  </Select>
                </Field>
              ))}
            </div>
          )}
          {!compact && days.length > 0 ? <p className="mt-2 text-sm text-ink/70">{s.busHowTo}</p> : null}
        </div>
      ) : null}
    </fieldset>
  );
}

/** The one-time sign-in details, ready to copy or send on WhatsApp. */
function SignInDetails({ t, email, password, onDone }: { t: Dictionary; email: string; password: string; onDone: () => void }) {
  const s = t.admin.staffPage;
  const [copied, setCopied] = useState(false);
  // The site's own address, without a hydration mismatch.
  const origin = useSyncExternalStore(
    noSubscribe,
    () => window.location.origin,
    () => "",
  );
  const link = `${origin}/admin-login`;
  const message = fmt(s.shareMessage, { link, email, password });

  return (
    <div role="status" className="mt-4 rounded-xl border-2 border-ink bg-success-bg p-4 shadow-brutal-sm">
      <p className="font-display text-lg font-semibold uppercase tracking-wide text-success">{s.detailsTitle}</p>
      <p className="mt-1 text-sm text-ink/80">{s.detailsBody}</p>
      <dl className="mt-3 grid gap-2 rounded-lg border-2 border-ink bg-white p-3 text-sm sm:grid-cols-[auto_1fr] sm:gap-x-4">
        <dt className="font-display uppercase text-ink/60">{s.signInPage}</dt>
        <dd className="ltr-iso break-all">{link}</dd>
        <dt className="font-display uppercase text-ink/60">{s.email}</dt>
        <dd className="ltr-iso break-all">{email}</dd>
        <dt className="font-display uppercase text-ink/60">{s.password}</dt>
        <dd className="ltr-iso select-all font-mono text-lg font-bold tracking-wider">{password}</dd>
      </dl>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          variant="dark"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(message);
              setCopied(true);
            } catch {
              setCopied(false);
            }
          }}
        >
          {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
          {copied ? s.copied : s.copy}
        </Button>
        <Button asChild size="sm" variant="success">
          <a href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noopener noreferrer">
            {s.whatsapp}
          </a>
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onDone}>
          {s.done}
        </Button>
      </div>
    </div>
  );
}

function StaffItem({
  t,
  row,
  isSelf,
  pending,
  buses,
  onSave,
  onReset,
}: {
  t: Dictionary;
  row: StaffRow;
  isSelf: boolean;
  pending: boolean;
  buses: BusChoice[];
  onSave: (email: string, value: TeamValue) => void;
  onReset: (row: StaffRow) => void;
}) {
  const s = t.admin.staffPage;
  const saved: TeamValue = { permissions: row.permissions, moderator: row.busIds.length > 0, busIds: row.busIds };
  const [value, setValue] = useState<TeamValue>(saved);
  const changed = !sameValue(value, saved);
  const problem = teamValueProblem(value);
  const myBuses = buses.filter((b) => row.busIds.includes(b.id));

  return (
    <li className="space-y-3 py-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="ltr-iso truncate font-semibold">
            {row.email}
            {isSelf ? <span className="ms-2 text-sm font-normal text-ink/60">{s.you}</span> : null}
          </p>
          <p className="text-sm text-ink/60">{row.lastSignInText ? fmt(s.lastSignIn, { time: row.lastSignInText }) : s.neverSignedIn}</p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {row.permissions.map((p) => (
            <Badge key={p} tone={p === "admin" ? "checked_in" : "neutral"}>
              {s.perm[p]}
            </Badge>
          ))}
          {myBuses.map((b) => (
            <Badge key={b.id} tone="pending_payment">
              <Bus aria-hidden className="size-3.5" />
              {fmt(s.busBadge, { bus: b.name, day: t.days[b.day] })}
            </Badge>
          ))}
        </div>
      </div>
      <PermissionPicker t={t} value={value} onChange={setValue} idPrefix={`perm-${row.userId}`} buses={buses} userId={row.userId} lockAdmin={isSelf} compact />
      <div className="flex flex-wrap gap-2">
        {changed ? (
          <>
            <Button size="sm" variant="dark" disabled={pending || problem !== null} onClick={() => onSave(row.email, value)}>
              {s.save}
            </Button>
            <Button size="sm" variant="ghost" disabled={pending} onClick={() => setValue(saved)}>
              {t.common.cancel}
            </Button>
          </>
        ) : null}
        {!isSelf ? (
          <>
            <ConfirmDialog
              trigger={
                <Button size="sm" variant="outline" disabled={pending}>
                  <KeyRound aria-hidden />
                  {s.newPassword}
                </Button>
              }
              title={s.confirmNewPassword}
              description={fmt(s.confirmNewPasswordBody, { email: row.email })}
              confirmLabel={s.newPassword}
              cancelLabel={t.common.cancel}
              onConfirm={() => onReset(row)}
            />
            <ConfirmDialog
              trigger={
                <Button size="sm" variant="outline" disabled={pending}>
                  <UserMinus aria-hidden />
                  {s.remove}
                </Button>
              }
              title={s.confirmRemove}
              description={row.email}
              confirmLabel={s.remove}
              cancelLabel={t.common.cancel}
              tone="danger"
              onConfirm={() => onSave(row.email, { permissions: [], moderator: false, busIds: [] })}
            />
          </>
        ) : null}
      </div>
      {changed && problem === "pick_bus" ? <p className="text-sm text-ink/60">{s.pickBus}</p> : null}
    </li>
  );
}

export function StaffManager({
  t,
  rows,
  buses = [],
  selfId,
  initialState = { outcome: null },
}: {
  t: Dictionary;
  rows: StaffRow[];
  buses?: BusChoice[];
  selfId: string;
  /** Development previews only: start on a given result. */
  initialState?: AdminActionState;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [state, setState] = useState<AdminActionState>(initialState);
  const [email, setEmail] = useState("");
  const fresh: TeamValue = { permissions: ["staff"], moderator: false, busIds: [] };
  const [value, setValue] = useState<TeamValue>(fresh);
  const problem = teamValueProblem(value);
  const s = t.admin.staffPage;

  const run = (fn: () => Promise<AdminActionState>, after?: (r: AdminActionState) => void) =>
    start(async () => {
      try {
        const r = await fn();
        setState(r);
        after?.(r);
        router.refresh();
      } catch {
        setState({ outcome: "error" });
      }
    });

  const add = () =>
    run(
      () => saveStaffAction({ email, permissions: value.permissions, busIds: value.busIds }),
      (r) => {
        if (r.outcome === "created" || r.outcome === "updated" || r.outcome === "unchanged") {
          setEmail("");
          setValue(fresh);
        }
      },
    );

  const message = state.tempPassword
    ? null
    : state.fieldErrors?.email
      ? { tone: "danger" as const, text: t.validation.invalid_email }
      : state.outcome === "updated" || state.outcome === "unchanged"
        ? { tone: "success" as const, text: s.savedExisting }
        : outcomeMessage(t, state);

  return (
    <div className="space-y-6">
      <Card className="p-5 shadow-brutal-sm">
        <h2 className="font-display text-xl font-bold uppercase">{s.addTitle}</h2>
        <p className="mb-4 mt-1 text-ink/80">{s.intro}</p>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <Field id="staff-email" label={s.email}>
            <Input
              id="staff-email"
              type="email"
              dir="ltr"
              autoComplete="off"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              className="shadow-none sm:max-w-md"
            />
          </Field>
          <PermissionPicker t={t} value={value} onChange={setValue} idPrefix="new-perm" buses={buses} />
          <Button type="submit" variant="dark" disabled={pending || !email || problem !== null}>
            <UserPlus aria-hidden />
            {pending ? s.adding : s.add}
          </Button>
          {problem ? <p className="text-sm text-ink/60">{problem === "pick_bus" ? s.pickBus : s.pickOne}</p> : null}
        </form>
        {state.tempPassword && state.email ? (
          <SignInDetails t={t} email={state.email} password={state.tempPassword} onDone={() => setState({ outcome: null })} />
        ) : message ? (
          <Alert tone={message.tone} live className="mt-4">
            {message.text}
          </Alert>
        ) : null}
      </Card>

      <Card className="p-5 shadow-brutal-sm">
        <h2 className="font-display text-xl font-bold uppercase">{fmt(s.current, { count: rows.length })}</h2>
        {rows.length === 0 ? (
          <p className="mt-2 text-ink/60">{s.none}</p>
        ) : (
          <ul className="divide-y divide-ink/10">
            {rows.map((r) => (
              <StaffItem
                // Remounts the row (resetting its ticks) when the saved permissions change.
                key={`${r.userId}:${r.permissions.join()}:${r.busIds.join()}`}
                t={t}
                row={r}
                isSelf={r.userId === selfId}
                pending={pending}
                buses={buses}
                onSave={(e, v) => run(() => saveStaffAction({ email: e, permissions: v.permissions, busIds: v.busIds }))}
                onReset={(row) => run(() => resetStaffPasswordAction({ userId: row.userId }))}
              />
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
