import { Card } from "@/components/ui/card";
import { formatDateTime } from "@/lib/format";
import { getI18n } from "@/lib/i18n/server";
import { listAudit } from "@/lib/services/admin";
import { requireAdminPage } from "@/lib/services/auth";

export default async function AuditPage() {
  await requireAdminPage();
  const { locale, t } = await getI18n();
  const rows = await listAudit(200);
  const a = t.admin.auditPage;
  if (rows.length === 0) {
    return (
      <Card className="p-8 text-center shadow-brutal-sm">
        <p className="font-display text-xl uppercase">{a.empty}</p>
      </Card>
    );
  }
  return (
    <div className="overflow-x-auto rounded-[var(--radius-card)] border-2 border-ink bg-white" tabIndex={0} aria-label={t.admin.audit}>
      <table className="w-full min-w-[760px] text-sm">
        <thead className="bg-blush-50 font-display uppercase tracking-wide">
          <tr>
            {[a.when, a.actor, a.action, a.target, a.details].map((h) => (
              <th key={h} scope="col" className="border-b-2 border-ink px-4 py-3 text-start font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-b border-ink/10 align-top last:border-0">
              <td className="whitespace-nowrap px-4 py-3">{formatDateTime(r.created_at, locale)}</td>
              <td className="ltr-iso px-4 py-3">{r.actor_email ?? "—"}</td>
              <td className="px-4 py-3 font-mono font-semibold">{r.action}</td>
              <td className="ltr-iso px-4 py-3 font-mono text-xs">{r.target_type ? `${r.target_type}:${r.target_id}` : "—"}</td>
              <td className="ltr-iso px-4 py-3 font-mono text-xs text-ink/70">
                <code className="break-all">{JSON.stringify(r.details)}</code>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
