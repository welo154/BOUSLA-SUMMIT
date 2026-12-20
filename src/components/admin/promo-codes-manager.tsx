"use client";

import { BadgePercent, ChevronDown, ChevronUp, Copy, Download, Pencil, Plus, Power, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  addPromoCodesAction,
  createPromoBatchAction,
  deletePromoBatchAction,
  deletePromoCodeAction,
  listPromoCodesAction,
  setPromoCodeActiveAction,
  updatePromoBatchAction,
  type AdminActionState,
} from "@/app/actions/admin";
import { Button } from "@/components/ui/button";
import { Alert, Badge, Card } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Checkbox, Field, Input, Textarea } from "@/components/ui/form-controls";
import type { Locale } from "@/lib/constants";
import { formatDateTime, toCairoLocalInput } from "@/lib/format";
import { fmt, type Dictionary } from "@/lib/i18n";
import { formatEgp } from "@/lib/pricing";
import type { DiscountKind } from "@/lib/promo";
import type { PromoBatch, PromoCodeRow } from "@/lib/services/promo-codes";
import { cn } from "@/lib/utils";
import { outcomeMessage } from "./ticket-controls";

type Draft = {
  name: string;
  discount_kind: DiscountKind;
  discount_value: string;
  uses_per_code: string;
  expires_at: string;
  is_active: boolean;
};

type Source = { mode: "generate"; count: string; prefix: string } | { mode: "custom"; codes: string };

const NEW_DRAFT: Draft = { name: "", discount_kind: "percent", discount_value: "100", uses_per_code: "1", expires_at: "", is_active: true };

const toDraft = (b: PromoBatch): Draft => ({
  name: b.name,
  discount_kind: b.discount_kind,
  discount_value: String(b.discount_value),
  uses_per_code: String(b.uses_per_code),
  expires_at: b.expires_at ? toCairoLocalInput(b.expires_at) : "",
  is_active: b.is_active,
});

const sourceInput = (s: Source) => (s.mode === "generate" ? { mode: "generate", count: s.count, prefix: s.prefix } : { mode: "custom", codes: s.codes });

export function PromoCodesManager({
  t,
  locale,
  batches,
  previewCodes,
}: {
  t: Dictionary;
  locale: Locale;
  batches: PromoBatch[];
  /** Development preview only: each list's codes, instead of asking the server. */
  previewCodes?: Record<string, PromoCodeRow[]>;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [state, setState] = useState<AdminActionState>({ outcome: null });
  const [creating, setCreating] = useState(batches.length === 0);
  const p = t.admin.promoPage;

  const run = (fn: () => Promise<AdminActionState>, onDone?: (r: AdminActionState) => void) =>
    start(async () => {
      try {
        const r = await fn();
        setState(r);
        if (["created", "added", "updated", "deleted"].includes(r.outcome ?? "")) {
          onDone?.(r);
          router.refresh();
        }
      } catch {
        setState({ outcome: "error" });
      }
    });

  const message =
    state.outcome === "created" || state.outcome === "added"
      ? { tone: "success" as const, text: fmt(state.outcome === "added" ? p.added : p.created, { count: state.count ?? 0 }) }
      : state.outcome === "deleted"
        ? { tone: "success" as const, text: p.deleted }
        : state.outcome === "in_use"
          ? { tone: "warning" as const, text: state.count ? fmt(p.in_use, { count: state.count }) : p.codeInUse }
          : state.outcome === "code_taken"
            ? { tone: "danger" as const, text: fmt(p.code_taken, { codes: (state.codes ?? []).slice(0, 10).join(", ") }) }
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

      {creating ? (
        <BatchEditor
          t={t}
          title={p.newList}
          initial={NEW_DRAFT}
          withSource
          pending={pending}
          errors={state.outcome === "invalid" ? state.fieldErrors : undefined}
          onSave={(d, source) =>
            run(
              () => createPromoBatchAction({ ...d, source: sourceInput(source!) }),
              () => setCreating(false),
            )
          }
          onCancel={batches.length > 0 ? () => setCreating(false) : undefined}
        />
      ) : (
        <Button variant="dark" onClick={() => setCreating(true)} disabled={pending} data-testid="promo-new">
          <Plus aria-hidden />
          {p.newList}
        </Button>
      )}

      {batches.length === 0 && !creating ? (
        <Card className="p-8 text-center shadow-brutal-sm">
          <p className="font-display text-xl uppercase">{p.empty}</p>
        </Card>
      ) : null}

      <ul className="space-y-4">
        {batches.map((b) => (
          <li key={b.id} data-testid="promo-batch">
            <BatchCard t={t} locale={locale} batch={b} pending={pending} run={run} previewCodes={previewCodes?.[b.id]} errors={state.outcome === "invalid" ? state.fieldErrors : undefined} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function discountText(t: Dictionary, locale: Locale, kind: DiscountKind, value: number) {
  if (kind === "percent") return value >= 100 ? t.admin.promoPage.free : `${value}%`;
  return formatEgp(value, locale);
}

function BatchCard({
  t,
  locale,
  batch: b,
  pending,
  run,
  errors,
  previewCodes,
}: {
  t: Dictionary;
  locale: Locale;
  batch: PromoBatch;
  previewCodes?: PromoCodeRow[];
  pending: boolean;
  run: (fn: () => Promise<AdminActionState>, onDone?: (r: AdminActionState) => void) => void;
  errors?: Record<string, string>;
}) {
  const p = t.admin.promoPage;
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [codes, setCodes] = useState<PromoCodeRow[] | null>(null);
  const [open, setOpen] = useState(false);
  const [loading, startLoading] = useTransition();
  const [copied, setCopied] = useState(false);
  const expired = b.is_expired;
  const totalUses = b.code_count * b.uses_per_code;

  const loadCodes = () =>
    startLoading(async () => {
      const rows = previewCodes ?? (await listPromoCodesAction({ id: b.id }).catch(() => null));
      setCodes(rows ?? []);
    });
  const toggle = () => {
    if (!open) loadCodes();
    setOpen(!open);
  };
  // Refresh the open code list after a change.
  const after = () => {
    if (open) loadCodes();
  };
  const copyAll = async () => {
    const rows = codes ?? (await listPromoCodesAction({ id: b.id }).catch(() => null)) ?? [];
    await navigator.clipboard?.writeText(rows.filter((c) => c.is_active).map((c) => c.code).join("\n")).catch(() => null);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  if (editing) {
    return (
      <BatchEditor
        t={t}
        title={b.name}
        hint={p.editHint}
        initial={toDraft(b)}
        pending={pending}
        errors={errors}
        onSave={(d) => run(() => updatePromoBatchAction({ ...d, id: b.id }), () => setEditing(false))}
        onCancel={() => setEditing(false)}
      />
    );
  }

  return (
    <Card className={cn("p-5 shadow-brutal-sm", (!b.is_active || expired) && "bg-white/70")}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-2 font-display text-xl font-bold uppercase" dir="auto">
            <BadgePercent aria-hidden className="size-5 shrink-0" />
            {b.name}
          </p>
          <p className="mt-1 text-sm text-ink/70">
            {fmt(p.codesCount, { count: b.code_count })} · {fmt(p.usedCount, { used: b.use_count, total: totalUses })} ·{" "}
            {fmt(p.paidCount, { count: b.paid_count })}
            {b.discount_given_egp > 0 ? ` · ${fmt(p.discountGiven, { amount: formatEgp(b.discount_given_egp, locale) })}` : ""}
          </p>
          {b.expires_at ? (
            <p className="text-sm text-ink/70">{fmt(p.expires, { date: formatDateTime(b.expires_at, locale) })}</p>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2">
          <Badge tone="active" data-testid="promo-discount-badge">
            {discountText(t, locale, b.discount_kind, b.discount_value)}
          </Badge>
          {!b.is_active ? <Badge tone="cancelled">{p.off}</Badge> : expired ? <Badge tone="revoked">{p.expired}</Badge> : null}
        </div>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={toggle} aria-expanded={open} data-testid="promo-show-codes">
          {open ? <ChevronUp aria-hidden /> : <ChevronDown aria-hidden />}
          {open ? p.hideCodes : p.showCodes}
        </Button>
        <Button size="sm" variant="outline" asChild>
          <a href={`/admin/promo-codes/export?batch=${b.id}`} download>
            <Download aria-hidden />
            {p.download}
          </a>
        </Button>
        <Button size="sm" variant="outline" onClick={copyAll}>
          <Copy aria-hidden />
          {copied ? p.copied : p.copyAll}
        </Button>
        <Button size="sm" variant="outline" disabled={pending} onClick={() => setEditing(true)}>
          <Pencil aria-hidden />
          {p.edit}
        </Button>
        <Button size="sm" variant="outline" disabled={pending} onClick={() => setAdding(!adding)}>
          <Plus aria-hidden />
          {p.addMore}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={pending}
          onClick={() => run(() => updatePromoBatchAction({ ...toDraft(b), id: b.id, is_active: !b.is_active }))}
        >
          <Power aria-hidden />
          {b.is_active ? p.switchOff : p.switchOn}
        </Button>
        {b.ever_used_count === 0 ? (
          <ConfirmDialog
            trigger={
              <Button size="sm" variant="outline" disabled={pending} aria-label={`${p.delete}: ${b.name}`}>
                <Trash2 aria-hidden />
              </Button>
            }
            title={p.confirmDelete}
            description={`${b.name} · ${fmt(p.codesCount, { count: b.code_count })}`}
            confirmLabel={p.delete}
            cancelLabel={t.common.cancel}
            tone="danger"
            onConfirm={() => run(() => deletePromoBatchAction({ id: b.id }))}
          />
        ) : null}
      </div>

      {adding ? (
        <AddCodes
          t={t}
          pending={pending}
          errors={errors}
          onAdd={(source) =>
            run(
              async () => {
                const r = await addPromoCodesAction({ id: b.id, source: sourceInput(source) });
                return r.outcome === "created" ? { ...r, outcome: "added" } : r;
              },
              () => {
                setAdding(false);
                after();
              },
            )
          }
        />
      ) : null}

      {open ? (
        <div className="mt-4 overflow-x-auto rounded-xl border-2 border-ink" data-testid="promo-codes-table">
          {loading && !codes ? (
            <p className="p-4 text-sm text-ink/70">…</p>
          ) : (
            <table className="w-full min-w-[34rem] text-sm">
              <thead className="bg-blush-50 text-start">
                <tr>
                  <th className="p-2 text-start">{p.code}</th>
                  <th className="p-2 text-start">{p.uses}</th>
                  <th className="p-2 text-start">{p.usedBy}</th>
                  <th className="p-2 text-start">{p.status}</th>
                  <th className="p-2">
                    <span className="sr-only">{p.edit}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {(codes ?? []).map((c) => (
                  <tr key={c.id} className="border-t border-ink/20">
                    <td className="p-2 font-mono font-semibold" dir="ltr">
                      {c.code}
                    </td>
                    <td className="p-2 tabular-nums">
                      {c.use_count} / {b.uses_per_code}
                    </td>
                    <td className="p-2" dir="auto">
                      {c.used_by ?? <span className="text-ink/50">{p.unused}</span>}
                    </td>
                    <td className="p-2">
                      <Badge tone={c.is_active ? "active" : "cancelled"}>{c.is_active ? p.active : p.off}</Badge>
                    </td>
                    <td className="p-2">
                      <div className="flex justify-end gap-1">
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={pending}
                          aria-label={`${c.is_active ? p.switchOff : p.switchOn}: ${c.code}`}
                          onClick={() => run(() => setPromoCodeActiveAction({ id: c.id, active: !c.is_active }), after)}
                        >
                          <Power aria-hidden />
                        </Button>
                        {c.ever_used_count === 0 ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={pending}
                            aria-label={`${p.deleteCode}: ${c.code}`}
                            onClick={() => run(() => deletePromoCodeAction({ id: c.id }), after)}
                          >
                            <Trash2 aria-hidden />
                          </Button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ) : null}
    </Card>
  );
}

function useErr(t: Dictionary, errors?: Record<string, string>) {
  return (k: string) => (errors?.[k] ? ((t.validation as Record<string, string>)[errors[k]] ?? t.common.genericError) : undefined);
}

function SourceFields({
  t,
  source,
  setSource,
  idPrefix,
  err,
}: {
  t: Dictionary;
  source: Source;
  setSource: (s: Source) => void;
  idPrefix: string;
  err: (k: string) => string | undefined;
}) {
  const p = t.admin.promoPage;
  return (
    <fieldset className="space-y-3 sm:col-span-2">
      <legend className="mb-1.5 font-display text-base font-medium uppercase tracking-wide">{p.codesSource}</legend>
      <div className="flex flex-wrap gap-2" role="radiogroup">
        {(["generate", "custom"] as const).map((m) => (
          <label
            key={m}
            className="flex cursor-pointer items-center gap-2 rounded-full border-2 border-ink bg-white px-4 py-2 text-sm font-semibold has-[:checked]:bg-blush"
          >
            <input
              type="radio"
              name={`${idPrefix}-mode`}
              className="sr-only"
              checked={source.mode === m}
              onChange={() => setSource(m === "generate" ? { mode: "generate", count: "50", prefix: "" } : { mode: "custom", codes: "" })}
            />
            {m === "generate" ? p.generate : p.custom}
          </label>
        ))}
      </div>
      {source.mode === "generate" ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id={`${idPrefix}-count`} label={p.count} error={err("count")}>
            <Input
              id={`${idPrefix}-count`}
              value={source.count}
              onChange={(e) => setSource({ ...source, count: e.target.value })}
              inputMode="numeric"
              dir="ltr"
              className="shadow-none"
            />
          </Field>
          <Field id={`${idPrefix}-prefix`} label={p.prefix} hint={p.prefixHint} error={err("prefix")}>
            <Input
              id={`${idPrefix}-prefix`}
              value={source.prefix}
              onChange={(e) => setSource({ ...source, prefix: e.target.value.toUpperCase() })}
              maxLength={20}
              dir="ltr"
              className="font-mono uppercase shadow-none"
            />
          </Field>
        </div>
      ) : (
        <Field id={`${idPrefix}-codes`} label={p.customCodes} hint={p.customHint} error={err("codes")}>
          <Textarea
            id={`${idPrefix}-codes`}
            value={source.codes}
            onChange={(e) => setSource({ ...source, codes: e.target.value })}
            rows={5}
            dir="ltr"
            className="font-mono uppercase shadow-none"
          />
        </Field>
      )}
    </fieldset>
  );
}

function BatchEditor({
  t,
  title,
  hint,
  initial,
  withSource = false,
  pending,
  errors,
  onSave,
  onCancel,
}: {
  t: Dictionary;
  title: string;
  hint?: string;
  initial: Draft;
  withSource?: boolean;
  pending: boolean;
  errors?: Record<string, string>;
  onSave: (d: Draft, source?: Source) => void;
  onCancel?: () => void;
}) {
  const p = t.admin.promoPage;
  const [d, setD] = useState<Draft>(initial);
  const [source, setSource] = useState<Source>({ mode: "generate", count: "50", prefix: "" });
  const err = useErr(t, errors);
  const id = (k: string) => `promo-${withSource ? "new" : "edit"}-${k}`;
  const free = d.discount_kind === "percent" && d.discount_value === "100";
  return (
    <Card className="p-5 shadow-brutal-sm" data-testid="promo-editor">
      <h2 className="font-display text-2xl font-bold uppercase" dir="auto">
        {title}
      </h2>
      {hint ? <p className="mt-1 text-sm text-ink/70">{hint}</p> : null}
      <form
        className="mt-4 grid gap-4 sm:grid-cols-2"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          onSave(d, withSource ? source : undefined);
        }}
      >
        <div className="sm:col-span-2">
          <Field id={id("name")} label={p.name} hint={p.nameHint} error={err("name")}>
            <Input id={id("name")} value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} maxLength={120} dir="auto" className="shadow-none" />
          </Field>
        </div>
        <fieldset className="sm:col-span-2">
          <legend className="mb-1.5 font-display text-base font-medium uppercase tracking-wide">{p.discountKind}</legend>
          <div className="flex flex-wrap gap-2">
            {(
              [
                { key: "free", label: p.free, on: free, set: { discount_kind: "percent", discount_value: "100" } },
                { key: "percent", label: p.percent, on: d.discount_kind === "percent" && !free, set: { discount_kind: "percent", discount_value: free ? "50" : d.discount_value } },
                { key: "amount", label: p.amount, on: d.discount_kind === "amount", set: { discount_kind: "amount", discount_value: d.discount_kind === "amount" ? d.discount_value : "100" } },
              ] as const
            ).map((o) => (
              <label
                key={o.key}
                className="flex cursor-pointer items-center gap-2 rounded-full border-2 border-ink bg-white px-4 py-2 text-sm font-semibold has-[:checked]:bg-blush"
              >
                <input type="radio" name={id("kind")} className="sr-only" checked={o.on} onChange={() => setD({ ...d, ...o.set })} />
                {o.label}
              </label>
            ))}
          </div>
        </fieldset>
        {!free ? (
          <Field
            id={id("discount_value")}
            label={p.discountValue}
            hint={d.discount_kind === "percent" ? p.percentHint : p.amountHint}
            error={err("discount_value")}
          >
            <Input
              id={id("discount_value")}
              value={d.discount_value}
              onChange={(e) => setD({ ...d, discount_value: e.target.value })}
              inputMode="numeric"
              dir="ltr"
              className="shadow-none"
            />
          </Field>
        ) : null}
        <Field id={id("uses_per_code")} label={p.usesPerCode} hint={p.usesHint} error={err("uses_per_code")}>
          <Input
            id={id("uses_per_code")}
            value={d.uses_per_code}
            onChange={(e) => setD({ ...d, uses_per_code: e.target.value })}
            inputMode="numeric"
            dir="ltr"
            className="shadow-none"
          />
        </Field>
        <Field id={id("expires_at")} label={p.expiresAt} error={err("expires_at")}>
          <Input
            id={id("expires_at")}
            type="datetime-local"
            value={d.expires_at}
            onChange={(e) => setD({ ...d, expires_at: e.target.value })}
            dir="ltr"
            className="shadow-none"
          />
        </Field>
        {withSource ? <SourceFields t={t} source={source} setSource={setSource} idPrefix={id("src")} err={err} /> : null}
        <label className="flex items-center gap-3 sm:col-span-2">
          <Checkbox checked={d.is_active} onChange={(e) => setD({ ...d, is_active: e.target.checked })} />
          <span>{p.isActive}</span>
        </label>
        <div className="flex flex-wrap gap-2 sm:col-span-2">
          <Button type="submit" variant="dark" disabled={pending} data-testid="promo-save">
            {pending ? (withSource ? p.creating : p.saving) : withSource ? p.create : p.save}
          </Button>
          {onCancel ? (
            <Button type="button" variant="ghost" onClick={onCancel}>
              {p.cancel}
            </Button>
          ) : null}
        </div>
      </form>
    </Card>
  );
}

function AddCodes({
  t,
  pending,
  errors,
  onAdd,
}: {
  t: Dictionary;
  pending: boolean;
  errors?: Record<string, string>;
  onAdd: (s: Source) => void;
}) {
  const [source, setSource] = useState<Source>({ mode: "generate", count: "10", prefix: "" });
  const err = useErr(t, errors);
  return (
    <form
      className="mt-4 grid gap-4 rounded-xl border-2 border-dashed border-ink p-4 sm:grid-cols-2"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        onAdd(source);
      }}
    >
      <SourceFields t={t} source={source} setSource={setSource} idPrefix="promo-add" err={err} />
      <div>
        <Button type="submit" variant="dark" disabled={pending}>
          <Plus aria-hidden />
          {t.admin.promoPage.add}
        </Button>
      </div>
    </form>
  );
}
