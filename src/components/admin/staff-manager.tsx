"use client";

import { Check, Copy, KeyRound, ReceiptText, ScanLine, ShieldCheck, UserMinus, UserPlus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useSyncExternalStore, useTransition } from "react";
import { resetStaffPasswordAction, saveStaffAction, type AdminActionState } from "@/app/actions/admin";
import { Button } from "@/components/ui/button";
import { Alert, Badge, Card } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Field, Input } from "@/components/ui/form-controls";
import { fmt, type Dictionary } from "@/lib/i18n";
import type { StaffPermission } from "@/lib/staff-permissions";
import { cn } from "@/lib/utils";
import { outcomeMessage } from "./ticket-controls";

export interface StaffRow {
  userId: string;
  email: string;
  permissions: StaffPermission[];
  lastSignInText: string | null;
}

const noSubscribe = () => () => {};

const ORDER: StaffPermission[] = ["staff", "approver", "admin"];
const ICONS = { staff: ScanLine, approver: ReceiptText, admin: ShieldCheck } as const;

/** Toggle cards for the three permissions. Admin covers the other two. */
function PermissionPicker({
  t,
  value,
  onChange,
  idPrefix,
  lockAdmin = false,
  compact = false,
}: {
  t: Dictionary;
  value: StaffPermission[];
  onChange: (next: StaffPermission[]) => void;
  idPrefix: string;
  lockAdmin?: boolean;
  compact?: boolean;
}) {
  const s = t.admin.staffPage;
  const isAdmin = value.includes("admin");
  const toggle = (p: StaffPermission) => onChange(value.includes(p) ? value.filter((v) => v !== p) : ORDER.filter((o) => o === p || value.includes(o)));
  return (
    <fieldset>
      <legend className={cn("mb-2 font-display text-base font-medium uppercase tracking-wide", compact && "sr-only")}>{s.permissions}</legend>
      <div className={cn("grid gap-2", compact ? "sm:grid-cols-3" : "sm:grid-cols-3 sm:gap-3")}>
        {ORDER.map((p) => {
          const Icon = ICONS[p];
          const checked = value.includes(p);
          const covered = p !== "admin" && isAdmin;
          const disabled = p === "admin" && lockAdmin;
          const id = `${idPrefix}-${p}`;
          return (
            <label
              key={p}
              htmlFor={id}
              className={cn(
                "flex cursor-pointer items-start gap-3 rounded-xl border-2 border-ink p-3 transition-colors",
                checked ? "bg-lavender/60" : covered ? "bg-blush-50" : "bg-white hover:bg-blush-50",
                disabled && "cursor-not-allowed opacity-70",
              )}
            >
              <input
                id={id}
                type="checkbox"
                className="checkbox-brand mt-0.5 size-6 shrink-0 cursor-pointer appearance-none rounded-md border-brand bg-white shadow-brutal-sm focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-tangerine/50"
                checked={checked}
                disabled={disabled}
                onChange={() => toggle(p)}
              />
              <span className="min-w-0">
                <span className="flex items-center gap-1.5 font-display text-base font-semibold uppercase tracking-wide">
                  <Icon aria-hidden className="size-5" />
                  {s.perm[p]}
                </span>
                {!compact ? <span className="mt-0.5 block text-sm text-ink/75">{s.permHint[p]}</span> : null}
                {covered && !checked ? <span className="mt-0.5 block text-xs text-ink/60">{s.coveredByAdmin}</span> : null}
              </span>
            </label>
          );
        })}
      </div>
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
  onSave,
  onReset,
}: {
  t: Dictionary;
  row: StaffRow;
  isSelf: boolean;
  pending: boolean;
  onSave: (email: string, permissions: StaffPermission[]) => void;
  onReset: (row: StaffRow) => void;
}) {
  const s = t.admin.staffPage;
  const [value, setValue] = useState<StaffPermission[]>(row.permissions);
  const changed = value.join() !== row.permissions.join();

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
        </div>
      </div>
      <PermissionPicker t={t} value={value} onChange={setValue} idPrefix={`perm-${row.userId}`} lockAdmin={isSelf} compact />
      <div className="flex flex-wrap gap-2">
        {changed ? (
          <>
            <Button size="sm" variant="dark" disabled={pending || value.length === 0} onClick={() => onSave(row.email, value)}>
              {s.save}
            </Button>
            <Button size="sm" variant="ghost" disabled={pending} onClick={() => setValue(row.permissions)}>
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
              onConfirm={() => onSave(row.email, [])}
            />
          </>
        ) : null}
      </div>
    </li>
  );
}

export function StaffManager({
  t,
  rows,
  selfId,
  initialState = { outcome: null },
}: {
  t: Dictionary;
  rows: StaffRow[];
  selfId: string;
  /** Development previews only: start on a given result. */
  initialState?: AdminActionState;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [state, setState] = useState<AdminActionState>(initialState);
  const [email, setEmail] = useState("");
  const [permissions, setPermissions] = useState<StaffPermission[]>(["staff"]);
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
      () => saveStaffAction({ email, permissions }),
      (r) => {
        if (r.outcome === "created" || r.outcome === "updated" || r.outcome === "unchanged") {
          setEmail("");
          setPermissions(["staff"]);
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
          <PermissionPicker t={t} value={permissions} onChange={setPermissions} idPrefix="new-perm" />
          <Button type="submit" variant="dark" disabled={pending || !email || permissions.length === 0}>
            <UserPlus aria-hidden />
            {pending ? s.adding : s.add}
          </Button>
          {permissions.length === 0 ? <p className="text-sm text-ink/60">{s.pickOne}</p> : null}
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
                key={`${r.userId}:${r.permissions.join()}`}
                t={t}
                row={r}
                isSelf={r.userId === selfId}
                pending={pending}
                onSave={(e, p) => run(() => saveStaffAction({ email: e, permissions: p }))}
                onReset={(row) => run(() => resetStaffPasswordAction({ userId: row.userId }))}
              />
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
