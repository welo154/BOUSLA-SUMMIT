import { notFound } from "next/navigation";
import { PromoCodesManager } from "@/components/admin/promo-codes-manager";
import { Alert } from "@/components/ui/card";
import { getI18n } from "@/lib/i18n/server";
import type { PromoBatch, PromoCodeRow } from "@/lib/services/promo-codes";

/**
 * DEVELOPMENT-ONLY harness: renders the admin promo codes screen with sample
 * lists, without authentication. Saving does nothing. 404 in production.
 */
const id = (n: number) => `00000000-0000-4000-a000-00000000000${n}`;

const BATCHES: PromoBatch[] = [
  {
    id: id(1),
    name: "TAJAN-BOUSLA",
    discount_kind: "percent",
    discount_value: 100,
    uses_per_code: 50,
    expires_at: "2027-02-04T20:00:00.000Z",
    is_active: true,
    created_at: "2026-12-23T10:00:00.000Z",
    code_count: 1,
    use_count: 3,
    paid_count: 3,
    discount_given_egp: 300,
    ever_used_count: 3,
    is_expired: false,
  },
  {
    id: id(2),
    name: "NILE-HALF",
    discount_kind: "percent",
    discount_value: 50,
    uses_per_code: 100,
    expires_at: null,
    is_active: true,
    created_at: "2026-12-22T10:00:00.000Z",
    code_count: 1,
    use_count: 31,
    paid_count: 25,
    discount_given_egp: 2150,
    ever_used_count: 31,
    is_expired: false,
  },
  {
    id: id(4),
    name: "BOUSLA-STAFF",
    discount_kind: "percent",
    discount_value: 100,
    uses_per_code: 60,
    expires_at: null,
    is_active: true,
    created_at: "2026-12-21T10:00:00.000Z",
    code_count: 1,
    use_count: 12,
    paid_count: 9,
    discount_given_egp: 0,
    ever_used_count: 12,
    is_expired: false,
    kind: "staff",
    bus_price_egp: 50,
  },
  {
    // A list made before 23 Dec, with many generated codes.
    id: id(3),
    name: "Cairo American College",
    discount_kind: "amount",
    discount_value: 50,
    uses_per_code: 1,
    expires_at: null,
    is_active: false,
    created_at: "2026-12-20T10:00:00.000Z",
    code_count: 40,
    use_count: 0,
    paid_count: 0,
    discount_given_egp: 0,
    ever_used_count: 0,
    is_expired: false,
  },
];

const CODES: PromoCodeRow[] = [
  {
    id: id(5),
    batch_id: id(1),
    code: "TAJAN-BOUSLA",
    is_active: true,
    created_at: "2026-12-23T10:00:00.000Z",
    use_count: 3,
    ever_used_count: 3,
    used_by: "Mona Adel, Youssef Hany, Salma Tarek",
  },
];

export default async function PromoPreviewPage(props: PageProps<"/dev/promo-preview">) {
  if (process.env.NODE_ENV === "production") notFound();
  const { locale, t } = await getI18n();
  const empty = (await props.searchParams).empty === "1";
  return (
    <div className="mx-auto max-w-5xl px-4 py-6">
      <Alert tone="warning" className="mb-5">
        Development preview — promo codes screen only, saving does nothing.
      </Alert>
      <PromoCodesManager t={t} locale={locale} batches={empty ? [] : BATCHES} previewCodes={{ [id(1)]: CODES }} />
    </div>
  );
}
