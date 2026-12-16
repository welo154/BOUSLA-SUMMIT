"use client";

import { Download, Eye, EyeOff, Pencil, Plus, Trash2, Users } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { Day } from "@/lib/constants";
import { deleteTransportPointAction, saveTransportPointAction, type AdminActionState } from "@/app/actions/admin";
import { Button } from "@/components/ui/button";
import { Alert, Badge, Card } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Checkbox, Field, Input } from "@/components/ui/form-controls";
import { cn } from "@/lib/utils";
import type { Locale } from "@/lib/constants";
import { formatClockTime, toTimeInput } from "@/lib/format";
import { fmt, type Dictionary } from "@/lib/i18n";
import { outcomeMessage } from "./ticket-controls";

export interface ManagedPoint {
  id: string;
  name_en: string;
  name_ar: string;
  details_en: string | null;
  details_ar: string | null;
  pickup_time: string | null;
  sort_order: number;
  is_active: boolean;
  riders: number;
  /** Seat limit (null = none) and seats held, including unpaid holds. */
  seat_limit: number | null;
  held: number;
}

interface Draft {
  id?: string;
  name_en: string;
  name_ar: string;
  details_en: string;
  details_ar: string;
  pickup_time: string;
  sort_order: string;
  is_active: boolean;
  seat_limit: string;
}

const toDraft = (p: ManagedPoint): Draft => ({
  id: p.id,
  name_en: p.name_en,
  name_ar: p.name_ar,
  details_en: p.details_en ?? "",
  details_ar: p.details_ar ?? "",
  pickup_time: toTimeInput(p.pickup_time),
  sort_order: String(p.sort_order),
  is_active: p.is_active,
  seat_limit: p.seat_limit === null ? "" : String(p.seat_limit),
});

export function TransportManager({
  t,
  locale,
  points,
  day = "summit",
}: {
  t: Dictionary;
  locale: Locale;
  points: ManagedPoint[];
  /** Which day's pickup points these are. */
  day?: Day;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [state, setState] = useState<AdminActionState>({ outcome: null });
  const p = t.admin.transportPage;
  const nextOrder = (points.reduce((m, x) => Math.max(m, x.sort_order), 0) + 10).toString();

  const run = (fn: () => Promise<AdminActionState>, after?: () => void) =>
    start(async () => {
      try {
        const r = await fn();
        setState(r);
        if (r.outcome === "created" || r.outcome === "updated" || r.outcome === "deleted") {
          after?.();
          router.refresh();
        }
      } catch {
        setState({ outcome: "error" });
      }
    });

  const save = (d: Draft) =>
    run(
      () => saveTransportPointAction({ ...d, sort_order: d.sort_order || "0" }, day),
      () => setEditing(null),
    );

  const message =
    state.outcome === "created" || state.outcome === "deleted"
      ? { tone: "success" as const, text: (t.admin.outcomes as Record<string, string>)[state.outcome]! }
      : state.outcome === "in_use"
        ? { tone: "warning" as const, text: fmt(t.admin.outcomes.in_use, { count: state.count ?? 0 }) }
        : state.outcome === "invalid"
          ? null
          : outcomeMessage(t, state);

  return (
    <div className="space-y-6">
      <p className="max-w-3xl text-ink/80">{p.intro}</p>

      {message ? (
        <Alert tone={message.tone} live>
          {message.text}
        </Alert>
      ) : null}

      {points.length === 0 ? (
        <Card className="p-8 text-center shadow-brutal-sm">
          <p className="font-display text-xl uppercase">{p.empty}</p>
        </Card>
      ) : (
        <ul className="space-y-3" data-testid="transport-points">
          {points.map((pt) =>
            editing === pt.id ? (
              <li key={pt.id}>
                <PointForm
                  t={t}
                  initial={toDraft(pt)}
                  pending={pending}
                  errors={state.outcome === "invalid" ? state.fieldErrors : undefined}
                  onSave={save}
                  onCancel={() => setEditing(null)}
                />
              </li>
            ) : (
              <li key={pt.id}>
                <Card className="flex flex-wrap items-center gap-4 p-4 shadow-brutal-sm">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold">{pt.name_en}</span>
                      <span className="text-ink/40">·</span>
                      <span className="font-semibold" dir="rtl" lang="ar">
                        {pt.name_ar}
                      </span>
                      <Badge tone={pt.is_active ? "active" : "neutral"}>{pt.is_active ? p.visible : p.hidden}</Badge>
                    </div>
                    <p className="mt-1 text-sm text-ink/70">
                      {[formatClockTime(pt.pickup_time, locale), locale === "ar" ? pt.details_ar : pt.details_en]
                        .filter(Boolean)
                        .join(" · ") || null}
                    </p>
                  </div>
                  <span className="rounded-full border-2 border-ink bg-blush px-3 py-1 font-display text-lg font-bold tabular-nums">
                    {fmt(p.riders, { count: pt.riders })}
                  </span>
                  {pt.seat_limit !== null ? (
                    <span
                      className={cn(
                        "rounded-full border-2 border-ink px-3 py-1 font-display text-sm font-bold tabular-nums",
                        pt.held >= pt.seat_limit ? "bg-danger text-white" : "bg-white",
                      )}
                      data-testid="point-seats"
                    >
                      {pt.held >= pt.seat_limit ? p.seatsFull : fmt(p.seatsUsed, { held: pt.held, limit: pt.seat_limit })}
                    </span>
                  ) : null}
                  <div className="flex flex-wrap gap-2">
                    <Button asChild size="sm" variant="ghost">
                      <Link href={`/admin/students?day=${day}&transport=${pt.id}`}>
                        <Users aria-hidden />
                        {p.viewStudents}
                      </Link>
                    </Button>
                    <Button asChild size="sm" variant="ghost">
                      <a href={`/admin/export?day=${day}&transport=${pt.id}`}>
                        <Download aria-hidden />
                        {p.manifest}
                      </a>
                    </Button>
                    <Button size="sm" variant="outline" disabled={pending} onClick={() => setEditing(pt.id)}>
                      <Pencil aria-hidden />
                      {p.edit}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={pending}
                      onClick={() => run(() => saveTransportPointAction({ ...toDraft(pt), is_active: !pt.is_active }, day))}
                    >
                      {pt.is_active ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
                      {pt.is_active ? p.hide : p.show}
                    </Button>
                    <ConfirmDialog
                      trigger={
                        <Button size="sm" variant="outline" disabled={pending} aria-label={`${p.delete}: ${pt.name_en}`}>
                          <Trash2 aria-hidden />
                        </Button>
                      }
                      title={p.confirmDelete}
                      description={`${pt.name_en} · ${pt.name_ar}`}
                      confirmLabel={p.delete}
                      cancelLabel={t.common.cancel}
                      tone="danger"
                      onConfirm={() => run(() => deleteTransportPointAction({ id: pt.id }))}
                    />
                  </div>
                </Card>
              </li>
            ),
          )}
        </ul>
      )}

      {editing === "new" ? (
        <PointForm
          t={t}
          initial={{ name_en: "", name_ar: "", details_en: "", details_ar: "", pickup_time: "", sort_order: nextOrder, is_active: true, seat_limit: "" }}
          pending={pending}
          errors={state.outcome === "invalid" ? state.fieldErrors : undefined}
          onSave={save}
          onCancel={() => setEditing(null)}
        />
      ) : (
        <Button variant="dark" onClick={() => setEditing("new")} disabled={pending}>
          <Plus aria-hidden />
          {p.add}
        </Button>
      )}
    </div>
  );
}

function PointForm({
  t,
  initial,
  pending,
  errors,
  onSave,
  onCancel,
}: {
  t: Dictionary;
  initial: Draft;
  pending: boolean;
  errors?: Record<string, string>;
  onSave: (d: Draft) => void;
  onCancel: () => void;
}) {
  const [d, setD] = useState<Draft>(initial);
  const p = t.admin.transportPage;
  const err = (k: string) => (errors?.[k] ? ((t.validation as Record<string, string>)[errors[k]] ?? t.common.genericError) : undefined);
  const prefix = initial.id ?? "new";
  const input = (key: keyof Omit<Draft, "id" | "is_active">, props: React.ComponentProps<"input"> = {}) => (
    <Input
      id={`${prefix}-${key}`}
      value={d[key]}
      onChange={(e) => setD({ ...d, [key]: e.target.value })}
      aria-invalid={errors?.[key] ? true : undefined}
      className="shadow-none"
      {...props}
    />
  );

  return (
    <Card className="p-5 shadow-brutal-sm">
      <form
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          onSave(d);
        }}
      >
        <Field id={`${prefix}-name_en`} label={p.name_en} error={err("name_en")}>
          {input("name_en", { maxLength: 120, required: true, dir: "ltr", lang: "en" })}
        </Field>
        <Field id={`${prefix}-name_ar`} label={p.name_ar} error={err("name_ar")}>
          {input("name_ar", { maxLength: 120, required: true, dir: "rtl", lang: "ar" })}
        </Field>
        <Field id={`${prefix}-details_en`} label={p.details_en} error={err("details_en")}>
          {input("details_en", { maxLength: 300, dir: "ltr", lang: "en" })}
        </Field>
        <Field id={`${prefix}-details_ar`} label={p.details_ar} error={err("details_ar")}>
          {input("details_ar", { maxLength: 300, dir: "rtl", lang: "ar" })}
        </Field>
        <Field id={`${prefix}-pickup_time`} label={p.pickup_time} error={err("pickup_time")}>
          {input("pickup_time", { type: "time", dir: "ltr" })}
        </Field>
        <Field id={`${prefix}-sort_order`} label={p.sort_order} error={err("sort_order")}>
          {input("sort_order", { type: "number", min: 0, max: 10000, inputMode: "numeric", dir: "ltr" })}
        </Field>
        <Field id={`${prefix}-seat_limit`} label={p.seat_limit} hint={p.seatLimitHint} error={err("seat_limit")}>
          {input("seat_limit", { type: "number", min: 1, max: 10000, inputMode: "numeric", dir: "ltr", placeholder: "—" })}
        </Field>
        <label className="flex cursor-pointer gap-3 sm:col-span-2">
          <Checkbox checked={d.is_active} onChange={(e) => setD({ ...d, is_active: e.target.checked })} />
          <span>{p.is_active}</span>
        </label>
        <div className="flex flex-wrap gap-3 sm:col-span-2">
          <Button type="submit" variant="dark" size="sm" disabled={pending}>
            {pending ? p.saving : p.save}
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
            {p.cancel}
          </Button>
        </div>
      </form>
    </Card>
  );
}
