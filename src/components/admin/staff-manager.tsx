"use client";

import { UserMinus, UserPlus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { roleAction, type AdminActionState } from "@/app/actions/admin";
import { Button } from "@/components/ui/button";
import { Alert, Badge, Card } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Field, Input, Select } from "@/components/ui/form-controls";
import type { Dictionary } from "@/lib/i18n";
import { outcomeMessage } from "./ticket-controls";

interface StaffRow {
  userId: string;
  role: "staff" | "admin";
  email: string;
}

export function StaffManager({ t, rows, selfId }: { t: Dictionary; rows: StaffRow[]; selfId: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [state, setState] = useState<AdminActionState>({ outcome: null });
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"staff" | "admin">("staff");
  const s = t.admin.staffPage;

  const submit = (input: { email: string; role: "staff" | "admin"; grant: boolean }) =>
    start(async () => {
      try {
        const r = await roleAction(input);
        setState(r);
        if (r.outcome === "updated" && input.grant) setEmail("");
        router.refresh();
      } catch {
        setState({ outcome: "error" });
      }
    });

  const msg = state.fieldErrors?.email ? { tone: "danger" as const, text: t.validation.invalid_email } : outcomeMessage(t, state);

  return (
    <div className="space-y-6">
      <Card className="p-5 shadow-brutal-sm">
        <p className="mb-4 text-ink/80">{s.intro}</p>
        <form
          className="grid gap-3 sm:grid-cols-[2fr_1fr_auto] sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            submit({ email, role, grant: true });
          }}
        >
          <Field id="staff-email" label={s.email}>
            <Input id="staff-email" type="email" dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} required className="shadow-none" />
          </Field>
          <Field id="staff-role" label={s.role}>
            <Select id="staff-role" value={role} onChange={(e) => setRole(e.target.value as "staff" | "admin")} className="shadow-none">
              <option value="staff">{s.roleStaff}</option>
              <option value="admin">{s.roleAdmin}</option>
            </Select>
          </Field>
          <Button type="submit" variant="dark" disabled={pending || !email}>
            <UserPlus aria-hidden />
            {s.grant}
          </Button>
        </form>
        {msg ? (
          <Alert tone={msg.tone} live className="mt-4">
            {msg.text}
          </Alert>
        ) : null}
      </Card>

      <Card className="p-5 shadow-brutal-sm">
        <h2 className="mb-3 font-display text-xl font-bold uppercase">{s.current}</h2>
        {rows.length === 0 ? (
          <p className="text-ink/60">{s.none}</p>
        ) : (
          <ul className="divide-y divide-ink/10">
            {rows.map((r) => (
              <li key={`${r.userId}-${r.role}`} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="ltr-iso truncate">{r.email}</span>
                  <Badge tone={r.role === "admin" ? "checked_in" : "neutral"}>{r.role === "admin" ? s.roleAdmin : s.roleStaff}</Badge>
                </div>
                {!(r.role === "admin" && r.userId === selfId) ? (
                  <ConfirmDialog
                    trigger={
                      <Button variant="outline" size="sm" disabled={pending}>
                        <UserMinus aria-hidden />
                        {s.revoke}
                      </Button>
                    }
                    title={s.confirmRevoke}
                    description={r.email}
                    confirmLabel={s.revoke}
                    cancelLabel={t.common.cancel}
                    tone="danger"
                    onConfirm={() => submit({ email: r.email, role: r.role, grant: false })}
                  />
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
