"use client";

import { Eye, EyeOff, Pencil, Plus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { deleteFacultyAction, saveFacultyAction, type AdminActionState } from "@/app/actions/admin";
import { Button } from "@/components/ui/button";
import { Alert, Badge, Card } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Checkbox, Field, Input, Textarea } from "@/components/ui/form-controls";
import type { Locale } from "@/lib/constants";
import { fmt, type Dictionary } from "@/lib/i18n";
import { outcomeMessage } from "./ticket-controls";

export interface ManagedFaculty {
  id: string;
  name_en: string;
  name_ar: string;
  description_en: string | null;
  description_ar: string | null;
  specialisations_en: string | null;
  specialisations_ar: string | null;
  capacity: number | null;
  sort_order: number;
  is_active: boolean;
  taken: number;
}

type Draft = {
  id?: string;
  name_en: string;
  name_ar: string;
  description_en: string;
  description_ar: string;
  specialisations_en: string;
  specialisations_ar: string;
  capacity: string;
  sort_order: string;
  is_active: boolean;
};

const toDraft = (f: ManagedFaculty): Draft => ({
  id: f.id,
  name_en: f.name_en,
  name_ar: f.name_ar,
  description_en: f.description_en ?? "",
  description_ar: f.description_ar ?? "",
  specialisations_en: f.specialisations_en ?? "",
  specialisations_ar: f.specialisations_ar ?? "",
  capacity: f.capacity === null ? "" : String(f.capacity),
  sort_order: String(f.sort_order),
  is_active: f.is_active,
});

const lines = (s: string | null) => (s ?? "").split("\n").map((x) => x.trim()).filter(Boolean);

export function FacultiesManager({ t, locale, faculties }: { t: Dictionary; locale: Locale; faculties: ManagedFaculty[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [state, setState] = useState<AdminActionState>({ outcome: null });
  const p = t.admin.facultiesPage;
  const ar = locale === "ar";
  const nextOrder = String(faculties.reduce((m, x) => Math.max(m, x.sort_order), 0) + 10);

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

  const save = (d: Draft) => run(() => saveFacultyAction({ ...d, sort_order: d.sort_order || "0" }), () => setEditing(null));

  const message =
    state.outcome === "created"
      ? { tone: "success" as const, text: p.created }
      : state.outcome === "deleted"
        ? { tone: "success" as const, text: p.deleted }
        : state.outcome === "in_use"
          ? { tone: "warning" as const, text: fmt(p.in_use, { count: state.count ?? 0 }) }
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

      {faculties.length === 0 && editing !== "new" ? (
        <Card className="p-8 text-center shadow-brutal-sm">
          <p className="font-display text-xl uppercase">{p.empty}</p>
        </Card>
      ) : null}

      <ul className="grid gap-4 lg:grid-cols-2">
        {faculties.map((f) => (
          <li key={f.id} data-testid="faculty-row">
            {editing === f.id ? (
              <FacultyEditor t={t} initial={toDraft(f)} pending={pending} errors={state.fieldErrors} onSave={save} onCancel={() => setEditing(null)} />
            ) : (
              <Card className="h-full p-5 shadow-brutal-sm">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-display text-xl font-bold uppercase" dir="auto">
                      {ar ? f.name_ar : f.name_en}
                    </p>
                    <p className="text-sm text-ink/60" dir="auto">
                      {ar ? f.name_en : f.name_ar}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {!f.is_active ? <Badge tone="cancelled">{p.hidden}</Badge> : null}
                    <Badge tone={f.capacity !== null && f.taken >= f.capacity ? "revoked" : "neutral"}>
                      {f.capacity === null ? fmt(p.taken, { taken: f.taken }) : fmt(p.takenOf, { taken: f.taken, capacity: f.capacity })}
                    </Badge>
                  </div>
                </div>
                {lines(ar ? f.specialisations_ar : f.specialisations_en).length > 0 ? (
                  <ul className="mt-3 flex flex-wrap gap-1.5 text-sm">
                    {lines(ar ? f.specialisations_ar : f.specialisations_en).map((s) => (
                      <li key={s} className="rounded-full border border-ink/30 px-2.5 py-0.5" dir="auto">
                        {s}
                      </li>
                    ))}
                  </ul>
                ) : null}
                <div className="mt-4 flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" disabled={pending} onClick={() => setEditing(f.id)}>
                    <Pencil aria-hidden />
                    {p.edit}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={pending}
                    onClick={() => run(() => saveFacultyAction({ ...toDraft(f), is_active: !f.is_active }))}
                  >
                    {f.is_active ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
                    {f.is_active ? t.admin.transportPage.hide : t.admin.transportPage.show}
                  </Button>
                  <ConfirmDialog
                    trigger={
                      <Button size="sm" variant="outline" disabled={pending} aria-label={`${p.delete}: ${f.name_en}`}>
                        <Trash2 aria-hidden />
                      </Button>
                    }
                    title={p.confirmDelete}
                    description={`${f.name_en} · ${f.name_ar}`}
                    confirmLabel={p.delete}
                    cancelLabel={t.common.cancel}
                    tone="danger"
                    onConfirm={() => run(() => deleteFacultyAction({ id: f.id }))}
                  />
                </div>
              </Card>
            )}
          </li>
        ))}
      </ul>

      {editing === "new" ? (
        <FacultyEditor
          t={t}
          initial={{
            name_en: "",
            name_ar: "",
            description_en: "",
            description_ar: "",
            specialisations_en: "",
            specialisations_ar: "",
            capacity: "",
            sort_order: nextOrder,
            is_active: true,
          }}
          pending={pending}
          errors={state.fieldErrors}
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

function FacultyEditor({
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
  const p = t.admin.facultiesPage;
  const err = (k: string) => (errors?.[k] ? ((t.validation as Record<string, string>)[errors[k]] ?? errors[k]) : undefined);
  const id = (k: string) => `faculty-${initial.id ?? "new"}-${k}`;
  const text = (k: "name_en" | "name_ar" | "description_en" | "description_ar") => (
    <Field id={id(k)} label={p[k]} error={err(k)}>
      <Input id={id(k)} value={d[k]} onChange={(e) => setD({ ...d, [k]: e.target.value })} dir={k.endsWith("_ar") ? "rtl" : "ltr"} className="shadow-none" />
    </Field>
  );
  const area = (k: "specialisations_en" | "specialisations_ar") => (
    <Field id={id(k)} label={p[k]} error={err(k)}>
      <Textarea id={id(k)} value={d[k]} onChange={(e) => setD({ ...d, [k]: e.target.value })} rows={4} dir={k.endsWith("_ar") ? "rtl" : "ltr"} className="shadow-none" />
    </Field>
  );
  return (
    <Card className="p-5 shadow-brutal-sm">
      <form
        className="grid gap-4 sm:grid-cols-2"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          onSave(d);
        }}
      >
        {text("name_en")}
        {text("name_ar")}
        {text("description_en")}
        {text("description_ar")}
        {area("specialisations_en")}
        {area("specialisations_ar")}
        <Field id={id("capacity")} label={p.capacity} error={err("capacity")}>
          <Input id={id("capacity")} value={d.capacity} onChange={(e) => setD({ ...d, capacity: e.target.value })} inputMode="numeric" dir="ltr" className="shadow-none" />
        </Field>
        <Field id={id("sort_order")} label={p.sort_order} error={err("sort_order")}>
          <Input id={id("sort_order")} value={d.sort_order} onChange={(e) => setD({ ...d, sort_order: e.target.value })} inputMode="numeric" dir="ltr" className="shadow-none" />
        </Field>
        <label className="flex items-center gap-3 sm:col-span-2">
          <Checkbox checked={d.is_active} onChange={(e) => setD({ ...d, is_active: e.target.checked })} />
          <span>{p.is_active}</span>
        </label>
        <div className="flex flex-wrap gap-2 sm:col-span-2">
          <Button type="submit" variant="dark" disabled={pending}>
            {pending ? p.saving : p.save}
          </Button>
          <Button type="button" variant="ghost" onClick={onCancel}>
            {p.cancel}
          </Button>
        </div>
      </form>
    </Card>
  );
}
