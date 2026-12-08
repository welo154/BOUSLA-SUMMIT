"use client";

import { Ban, MailPlus, RotateCcw, XCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { adminResendAction, ticketStatusAction, type AdminActionState } from "@/app/actions/admin";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Label, Textarea } from "@/components/ui/form-controls";
import type { TicketStatus } from "@/lib/constants";
import { fmt, type Dictionary } from "@/lib/i18n";

export function outcomeMessage(t: Dictionary, s: AdminActionState): { tone: "success" | "warning" | "danger"; text: string } | null {
  if (!s.outcome) return null;
  const o = t.admin.outcomes as Record<string, string>;
  if (s.outcome === "updated" || s.outcome === "queued") {
    if (s.outcome === "queued" && s.emailConfigured === false) return { tone: "warning", text: t.admin.emailUnconfigured };
    return { tone: "success", text: o[s.outcome]! };
  }
  if (s.outcome === "unchanged") return { tone: "warning", text: o.unchanged! };
  if (s.outcome === "rate_limited") return { tone: "warning", text: t.common.rateLimited };
  if (s.outcome === "cooldown") return { tone: "warning", text: fmt(o.cooldown!, { seconds: s.retryAfterSeconds ?? 30 }) };
  if (s.outcome === "capacity_below_allocated") return { tone: "danger", text: fmt(o.capacity_below_allocated!, { allocated: s.allocated ?? 0 }) };
  if (s.outcome === "invalid") return { tone: "danger", text: t.common.genericError };
  return { tone: "danger", text: o[s.outcome] ?? t.common.genericError };
}

export function TicketControls({ t, ticketId, status }: { t: Dictionary; ticketId: string; status: TicketStatus }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [state, setState] = useState<AdminActionState>({ outcome: null });
  const [reason, setReason] = useState("");
  const d = t.admin.detail;

  const run = (fn: () => Promise<AdminActionState>) =>
    start(async () => {
      try {
        const r = await fn();
        setState(r);
        setReason("");
        router.refresh();
      } catch {
        setState({ outcome: "error" });
      }
    });

  const reasonField = (
    <div>
      <Label htmlFor="reason" className="text-sm normal-case">
        {d.reason}
      </Label>
      <Textarea id="reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} className="min-h-20 shadow-none" />
    </div>
  );

  const msg = outcomeMessage(t, state);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3">
        {status === "active" || status === "checked_in" ? (
          <Button variant="outline" size="sm" disabled={pending} onClick={() => run(() => adminResendAction({ ticketId }))}>
            <MailPlus aria-hidden />
            {d.resend}
          </Button>
        ) : null}
        {status === "active" ? (
          <>
            <ConfirmDialog
              trigger={
                <Button variant="danger" size="sm" disabled={pending}>
                  <Ban aria-hidden />
                  {d.revoke}
                </Button>
              }
              title={d.revoke}
              description={d.confirmRevoke}
              confirmLabel={d.revoke}
              cancelLabel={t.common.cancel}
              tone="danger"
              onConfirm={() => run(() => ticketStatusAction({ ticketId, action: "revoke", reason }))}
            >
              {reasonField}
            </ConfirmDialog>
            <ConfirmDialog
              trigger={
                <Button variant="outline" size="sm" disabled={pending}>
                  <XCircle aria-hidden />
                  {d.cancel}
                </Button>
              }
              title={d.cancel}
              description={d.confirmCancel}
              confirmLabel={d.cancel}
              cancelLabel={t.common.cancel}
              tone="danger"
              onConfirm={() => run(() => ticketStatusAction({ ticketId, action: "cancel", reason }))}
            >
              {reasonField}
            </ConfirmDialog>
          </>
        ) : null}
        {status === "revoked" || status === "cancelled" ? (
          <ConfirmDialog
            trigger={
              <Button variant="success" size="sm" disabled={pending}>
                <RotateCcw aria-hidden />
                {d.reactivate}
              </Button>
            }
            title={d.reactivate}
            description={d.confirmReactivate}
            confirmLabel={d.reactivate}
            cancelLabel={t.common.cancel}
            onConfirm={() => run(() => ticketStatusAction({ ticketId, action: "reactivate", reason }))}
          >
            {reasonField}
          </ConfirmDialog>
        ) : null}
      </div>
      {msg ? (
        <Alert tone={msg.tone} live>
          {msg.text}
        </Alert>
      ) : null}
    </div>
  );
}
