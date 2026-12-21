"use client";

import { ArrowDown, ArrowUp, MapPin, Pencil, Plus, RotateCcw, Smartphone, Trash2, X } from "lucide-react";
import { TrackerAppSetup } from "@/components/staff/tracker-app-setup";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  deleteBusAction,
  resetBusTripAction,
  saveBusAction,
  resolveMapLinkAction,
  setPointLocationAction,
  type BusActionState,
} from "@/app/actions/buses";
import { Button } from "@/components/ui/button";
import { Alert, Card } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Field, Input } from "@/components/ui/form-controls";
import { formatCoordinates, googleMapsUrl, isShortMapLink, parseCoordinates, type BusView, type LatLng } from "@/lib/bus-tracking";
import type { Day, Locale } from "@/lib/constants";
import { formatClockTime } from "@/lib/format";
import { fmt, type Dictionary } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export interface ManagedBus {
  id: string;
  name: string;
  plate: string | null;
  sortOrder: number;
  moderatorEmail: string | null;
  /** Checkpoint ids in route order. */
  stops: string[];
  started: boolean;
  trackerLinkedAt: string | null;
  source: BusView["source"];
  position: BusView["position"];
}

export interface ManagedCheckpoint {
  id: string;
  name_en: string;
  name_ar: string;
  pickup_time: string | null;
  is_active: boolean;
  location: LatLng | null;
  riders: number;
}

interface Draft {
  id?: string;
  name: string;
  plate: string;
  sort_order: string;
  moderator_email: string;
  stops: string[];
}

/** Buses, their moderators and routes, and where each checkpoint is on the map. */
export function BusesManager({
  t,
  locale,
  day,
  buses,
  checkpoints,
}: {
  t: Dictionary;
  locale: Locale;
  day: Day;
  buses: ManagedBus[];
  checkpoints: ManagedCheckpoint[];
}) {
  const p = t.admin.busesPage;
  const router = useRouter();
  const [pending, start] = useTransition();
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [trackerFor, setTrackerFor] = useState<string | null>(null);
  const [state, setState] = useState<BusActionState>({ outcome: null });
  const byId = new Map(checkpoints.map((c) => [c.id, c]));
  const name = (c: { name_en: string; name_ar: string }) => (locale === "ar" ? c.name_ar : c.name_en);
  const nextOrder = String(buses.reduce((m, b) => Math.max(m, b.sortOrder), 0) + 10);

  const run = (fn: () => Promise<BusActionState>, after?: () => void) =>
    start(async () => {
      try {
        const r = await fn();
        setState(r);
        if (["created", "updated", "deleted", "reset"].includes(r.outcome ?? "")) {
          after?.();
          router.refresh();
        }
      } catch {
        setState({ outcome: "error" });
      }
    });

  const messages = p.outcomes as Record<string, string>;
  const message = state.outcome
    ? state.outcome === "rate_limited"
      ? { tone: "warning" as const, text: t.common.rateLimited }
      : ["created", "updated", "deleted", "reset"].includes(state.outcome)
        ? { tone: "success" as const, text: messages[state.outcome] ?? t.admin.outcomes.updated }
        : state.outcome === "invalid"
          ? null
          : { tone: "danger" as const, text: messages[state.outcome] ?? (t.admin.outcomes as Record<string, string>)[state.outcome] ?? t.common.genericError }
    : null;

  const unassigned = checkpoints.filter((c) => c.is_active && !buses.some((b) => b.stops.includes(c.id)));

  return (
    <div className="space-y-8">
      <section aria-labelledby="manage-buses" className="space-y-4">
        <div>
          <h2 id="manage-buses" className="font-display text-2xl font-bold uppercase">
            {p.manageTitle}
          </h2>
          <p className="mt-1 max-w-3xl text-ink/80">{p.manageIntro}</p>
        </div>

        {message ? (
          <Alert tone={message.tone} live>
            {message.text}
          </Alert>
        ) : null}

        {unassigned.length && buses.length ? (
          <Alert tone="warning">{fmt(p.unassigned, { names: unassigned.map(name).join(locale === "ar" ? "، " : ", ") })}</Alert>
        ) : null}

        <ul className="space-y-3" data-testid="bus-list">
          {buses.map((bus) =>
            editing === bus.id ? (
              <li key={bus.id}>
                <BusForm
                  t={t}
                  locale={locale}
                  checkpoints={checkpoints}
                  pending={pending}
                  errors={state.outcome === "invalid" ? state.fieldErrors : undefined}
                  initial={{
                    id: bus.id,
                    name: bus.name,
                    plate: bus.plate ?? "",
                    sort_order: String(bus.sortOrder),
                    moderator_email: bus.moderatorEmail ?? "",
                    stops: bus.stops,
                  }}
                  onSave={(d) => run(() => saveBusAction(d, day), () => setEditing(null))}
                  onCancel={() => setEditing(null)}
                />
              </li>
            ) : (
              <li key={bus.id}>
                <Card className="flex flex-wrap items-start gap-4 p-4 shadow-brutal-sm">
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2">
                      <span className="font-display text-lg font-bold uppercase">{bus.name}</span>
                      {bus.plate ? <span className="ltr-iso rounded border border-ink/40 px-1.5 font-mono text-xs">{bus.plate}</span> : null}
                    </p>
                    <p className={cn("ltr-iso mt-1 text-sm", bus.moderatorEmail ? "text-ink/80" : "font-semibold text-warning")}>
                      {bus.moderatorEmail ? fmt(p.moderatorIs, { email: bus.moderatorEmail }) : p.noModerator}
                    </p>
                    <p className="mt-1 text-sm text-ink/70">
                      {bus.stops.length
                        ? bus.stops.map((id, i) => `${i + 1}. ${byId.get(id) ? name(byId.get(id)!) : "—"}`).join("  →  ")
                        : p.noRoute}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="outline" disabled={pending} onClick={() => setEditing(bus.id)}>
                      <Pencil aria-hidden />
                      {p.edit}
                    </Button>
                    <Button
                      size="sm"
                      variant={trackerFor === bus.id ? "dark" : "outline"}
                      aria-expanded={trackerFor === bus.id}
                      onClick={() => setTrackerFor(trackerFor === bus.id ? null : bus.id)}
                    >
                      <Smartphone aria-hidden />
                      {bus.trackerLinkedAt ? p.trackerOn : p.tracker}
                    </Button>
                    {bus.started ? (
                      <ConfirmDialog
                        trigger={
                          <Button size="sm" variant="outline" disabled={pending}>
                            <RotateCcw aria-hidden />
                            {p.reset}
                          </Button>
                        }
                        title={p.resetConfirm}
                        description={p.resetConfirmBody}
                        confirmLabel={p.reset}
                        cancelLabel={t.common.cancel}
                        tone="danger"
                        onConfirm={() => run(() => resetBusTripAction({ id: bus.id }))}
                      />
                    ) : null}
                    <ConfirmDialog
                      trigger={
                        <Button size="sm" variant="outline" disabled={pending} aria-label={`${p.delete}: ${bus.name}`}>
                          <Trash2 aria-hidden />
                        </Button>
                      }
                      title={p.deleteConfirm}
                      description={bus.name}
                      confirmLabel={p.delete}
                      cancelLabel={t.common.cancel}
                      tone="danger"
                      onConfirm={() => run(() => deleteBusAction({ id: bus.id }))}
                    />
                  </div>
                  {trackerFor === bus.id ? (
                    <div className="w-full border-t-2 border-dashed border-ink/20 pt-4">
                      <p className="mb-3 text-sm text-ink/80">{p.trackerIntro}</p>
                      <TrackerAppSetup t={t} locale={locale} bus={{ id: bus.id, name: bus.name, trackerLinkedAt: bus.trackerLinkedAt, source: bus.source, position: bus.position }} compact />
                    </div>
                  ) : null}
                </Card>
              </li>
            ),
          )}
        </ul>

        {editing === "new" ? (
          <BusForm
            t={t}
            locale={locale}
            checkpoints={checkpoints}
            pending={pending}
            errors={state.outcome === "invalid" ? state.fieldErrors : undefined}
            initial={{
              name: fmt(p.defaultName, { n: buses.length + 1 }),
              plate: "",
              sort_order: nextOrder,
              moderator_email: "",
              stops: unassigned.map((c) => c.id),
            }}
            onSave={(d) => run(() => saveBusAction(d, day), () => setEditing(null))}
            onCancel={() => setEditing(null)}
          />
        ) : (
          <Button variant="dark" onClick={() => setEditing("new")} disabled={pending} data-testid="add-bus">
            <Plus aria-hidden />
            {p.add}
          </Button>
        )}

        <Alert tone="info" title={p.howTitle}>
          <span className="inline-flex items-start gap-2">
            <Smartphone aria-hidden className="mt-0.5 size-4 shrink-0" />
            <span>{p.howBody}</span>
          </span>
        </Alert>
      </section>

      <CheckpointLocations t={t} locale={locale} checkpoints={checkpoints} />
    </div>
  );
}

function BusForm({
  t,
  locale,
  checkpoints,
  initial,
  pending,
  errors,
  onSave,
  onCancel,
}: {
  t: Dictionary;
  locale: Locale;
  checkpoints: ManagedCheckpoint[];
  initial: Draft;
  pending: boolean;
  errors?: Record<string, string>;
  onSave: (d: Draft) => void;
  onCancel: () => void;
}) {
  const p = t.admin.busesPage;
  const [d, setD] = useState<Draft>(initial);
  const prefix = initial.id ?? "new-bus";
  const err = (k: string) => (errors?.[k] ? ((t.validation as Record<string, string>)[errors[k]] ?? t.common.genericError) : undefined);
  const name = (c: { name_en: string; name_ar: string }) => (locale === "ar" ? c.name_ar : c.name_en);
  const byId = new Map(checkpoints.map((c) => [c.id, c]));
  const offRoute = checkpoints.filter((c) => !d.stops.includes(c.id));

  const move = (i: number, delta: number) => {
    const stops = [...d.stops];
    const j = i + delta;
    if (j < 0 || j >= stops.length) return;
    [stops[i], stops[j]] = [stops[j], stops[i]];
    setD({ ...d, stops });
  };

  return (
    <Card className="p-5 shadow-brutal-sm">
      <form
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          onSave({ ...d, sort_order: d.sort_order || "0" });
        }}
      >
        <Field id={`${prefix}-name`} label={p.name} error={err("name")}>
          <Input id={`${prefix}-name`} value={d.name} maxLength={60} required onChange={(e) => setD({ ...d, name: e.target.value })} className="shadow-none" />
        </Field>
        <Field id={`${prefix}-plate`} label={p.plate} error={err("plate")}>
          <Input id={`${prefix}-plate`} value={d.plate} maxLength={30} dir="auto" onChange={(e) => setD({ ...d, plate: e.target.value })} className="shadow-none" />
        </Field>
        <Field id={`${prefix}-moderator`} label={p.moderator} hint={p.moderatorHint} error={err("moderator_email")}>
          <Input
            id={`${prefix}-moderator`}
            type="email"
            inputMode="email"
            autoComplete="off"
            dir="ltr"
            value={d.moderator_email}
            onChange={(e) => setD({ ...d, moderator_email: e.target.value })}
            className="shadow-none"
          />
        </Field>
        <Field id={`${prefix}-order`} label={p.order} error={err("sort_order")}>
          <Input
            id={`${prefix}-order`}
            type="number"
            min={0}
            max={10000}
            inputMode="numeric"
            dir="ltr"
            value={d.sort_order}
            onChange={(e) => setD({ ...d, sort_order: e.target.value })}
            className="shadow-none"
          />
        </Field>

        <fieldset className="sm:col-span-2">
          <legend className="font-semibold">{p.route}</legend>
          <p className="text-sm text-ink/70">{p.routeHint}</p>
          {d.stops.length ? (
            <ol className="mt-3 space-y-2" data-testid="route-stops">
              {d.stops.map((id, i) => {
                const c = byId.get(id);
                return (
                  <li key={id} className="flex items-center gap-2 rounded-xl border-2 border-ink bg-blush-50 px-3 py-2">
                    <span className="font-display font-bold tabular-nums">{i + 1}.</span>
                    <span className="min-w-0 flex-1 truncate">
                      {c ? name(c) : "—"}
                      {c?.pickup_time ? <span className="text-ink/60"> · {formatClockTime(c.pickup_time, locale)}</span> : null}
                    </span>
                    <Button type="button" size="icon" variant="ghost" className="size-9" aria-label={p.moveUp} disabled={i === 0} onClick={() => move(i, -1)}>
                      <ArrowUp aria-hidden />
                    </Button>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="size-9"
                      aria-label={p.moveDown}
                      disabled={i === d.stops.length - 1}
                      onClick={() => move(i, 1)}
                    >
                      <ArrowDown aria-hidden />
                    </Button>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="size-9"
                      aria-label={p.removeStop}
                      onClick={() => setD({ ...d, stops: d.stops.filter((x) => x !== id) })}
                    >
                      <X aria-hidden />
                    </Button>
                  </li>
                );
              })}
            </ol>
          ) : (
            <p className="mt-3 text-sm font-semibold text-warning">{p.noRoute}</p>
          )}
          {offRoute.length ? (
            <div className="mt-3 flex flex-wrap gap-2">
              {offRoute.map((c) => (
                <Button key={c.id} type="button" size="sm" variant="outline" onClick={() => setD({ ...d, stops: [...d.stops, c.id] })}>
                  <Plus aria-hidden />
                  {name(c)}
                  {!c.is_active ? ` (${p.hidden})` : ""}
                </Button>
              ))}
            </div>
          ) : null}
        </fieldset>

        <div className="flex flex-wrap gap-3 sm:col-span-2">
          <Button type="submit" variant="dark" size="sm" disabled={pending}>
            {pending ? t.common.saving : p.save}
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
            {t.common.cancel}
          </Button>
        </div>
      </form>
    </Card>
  );
}

function CheckpointLocations({ t, locale, checkpoints }: { t: Dictionary; locale: Locale; checkpoints: ManagedCheckpoint[] }) {
  const p = t.admin.busesPage;
  const router = useRouter();
  const [pending, start] = useTransition();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, "invalid" | "no_position" | false>>({});
  const [saved, setSaved] = useState<string | null>(null);
  const name = (c: { name_en: string; name_ar: string }) => (locale === "ar" ? c.name_ar : c.name_en);

  const save = (c: ManagedCheckpoint) => {
    const raw = drafts[c.id] ?? formatCoordinates(c.location);
    const direct = raw.trim() ? parseCoordinates(raw) : null;
    const short = !direct && isShortMapLink(raw);
    if (raw.trim() && !direct && !short) {
      setErrors({ ...errors, [c.id]: "invalid" });
      return;
    }
    setErrors({ ...errors, [c.id]: false });
    start(async () => {
      let at: LatLng | null = direct;
      if (short) {
        // maps.app.goo.gl links only say where they point once opened: the server opens it.
        const res = await resolveMapLinkAction({ link: raw }).catch(() => ({ outcome: "error" }) as { outcome: string; lat?: number; lng?: number });
        if (res.outcome !== "resolved" || res.lat == null || res.lng == null) {
          setErrors((e) => ({ ...e, [c.id]: res.outcome === "no_position" ? "no_position" : "invalid" }));
          return;
        }
        at = { lat: res.lat, lng: res.lng };
      }
      const r = await setPointLocationAction({ pointId: c.id, lat: at?.lat ?? null, lng: at?.lng ?? null }).catch(() => ({
        outcome: "error",
      }));
      if (r.outcome === "updated") {
        setSaved(c.id);
        setDrafts((cur) => Object.fromEntries(Object.entries(cur).filter(([k]) => k !== c.id)));
        router.refresh();
      } else setErrors((e) => ({ ...e, [c.id]: "invalid" }));
    });
  };

  if (checkpoints.length === 0) return null;
  return (
    <section aria-labelledby="checkpoint-locations" className="space-y-3">
      <h2 id="checkpoint-locations" className="font-display text-2xl font-bold uppercase">
        {p.locationsTitle}
      </h2>
      <p className="max-w-3xl text-ink/80">{p.locationsIntro}</p>
      <ul className="grid gap-3 md:grid-cols-2" data-testid="checkpoint-locations">
        {checkpoints.map((c) => {
          const id = `loc-${c.id}`;
          const value = drafts[c.id] ?? formatCoordinates(c.location);
          return (
            <li key={c.id}>
              <Card className="p-4 shadow-brutal-sm">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    save(c);
                  }}
                >
                  <label htmlFor={id} className="flex items-center gap-2 font-semibold">
                    <MapPin aria-hidden className={cn("size-4", c.location ? "text-success" : "text-ink/40")} />
                    {name(c)}
                    {!c.location ? <span className="text-xs font-normal text-warning">· {p.notMapped}</span> : null}
                  </label>
                  <div className="mt-2 flex gap-2">
                    <Input
                      id={id}
                      dir="ltr"
                      value={value}
                      placeholder={p.locationPlaceholder}
                      aria-invalid={errors[c.id] ? true : undefined}
                      aria-describedby={errors[c.id] ? `${id}-err` : undefined}
                      onChange={(e) => {
                        setDrafts({ ...drafts, [c.id]: e.target.value });
                        setSaved(null);
                      }}
                      className="min-w-0 flex-1 shadow-none"
                    />
                    <Button type="submit" size="sm" variant="outline" disabled={pending}>
                      {p.saveLocation}
                    </Button>
                  </div>
                  {errors[c.id] ? (
                    <p id={`${id}-err`} className="mt-1 text-sm font-semibold text-danger">
                      {errors[c.id] === "no_position" ? p.locationNoPosition : p.locationInvalid}
                    </p>
                  ) : saved === c.id ? (
                    <p className="mt-1 text-sm font-semibold text-success" role="status">
                      {t.common.saved}
                    </p>
                  ) : c.location ? (
                    <a
                      className="mt-1 inline-block text-sm text-violet underline"
                      href={googleMapsUrl(c.location)}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {p.checkOnMap}
                    </a>
                  ) : null}
                </form>
              </Card>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
