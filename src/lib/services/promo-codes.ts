import "server-only";
import { toCsv } from "@/lib/csv";
import { log } from "@/lib/log";
import type { DiscountKind, PromoBatchInput, PromoDiscount, PromoKind } from "@/lib/promo";
import { adminClient } from "@/lib/supabase/admin";

/*
 * School promo codes. Every change goes through a SECURITY DEFINER database
 * function that re-checks the admin role (20261221000100_promo_codes.sql).
 */

export type PromoCheck =
  | { outcome: "valid"; discount: PromoDiscount }
  | { outcome: "invalid" | "expired" | "used_up" | "already_used" | "staff_code" | "error" };

/** The booking form's "Apply": is this code usable, and what does it take off? */
export async function checkPromoCode(userId: string | null, code: string): Promise<PromoCheck> {
  const { data, error } = await adminClient().rpc("check_promo_code", { p_user_id: userId, p_code: code });
  if (error) {
    log.error("promo.check_failed", { error: error.message, code: error.code });
    return { outcome: "error" };
  }
  const r = (data ?? {}) as { outcome?: string; code?: string; discount_kind?: DiscountKind; discount_value?: number };
  if (r.outcome === "valid" && r.code && r.discount_kind && typeof r.discount_value === "number") {
    return { outcome: "valid", discount: { code: r.code, kind: r.discount_kind, value: r.discount_value } };
  }
  if (r.outcome === "invalid" || r.outcome === "expired" || r.outcome === "used_up" || r.outcome === "already_used" || r.outcome === "staff_code") {
    return { outcome: r.outcome };
  }
  return { outcome: "error" };
}

export type StaffCodeCheck =
  | { outcome: "valid"; code: string; busPrice: number }
  | { outcome: "invalid" | "expired" | "used_up" | "already_used" | "error" };

/** The staff form's first step: is this staff code usable, and what does the bus cost with it? */
export async function checkStaffCode(userId: string | null, code: string): Promise<StaffCodeCheck> {
  const { data, error } = await adminClient().rpc("check_staff_code", { p_user_id: userId, p_code: code });
  if (error) {
    log.error("promo.staff_check_failed", { error: error.message, code: error.code });
    return { outcome: "error" };
  }
  const r = (data ?? {}) as { outcome?: string; code?: string; bus_price_egp?: number };
  if (r.outcome === "valid" && r.code && typeof r.bus_price_egp === "number") {
    return { outcome: "valid", code: r.code, busPrice: r.bus_price_egp };
  }
  if (r.outcome === "invalid" || r.outcome === "expired" || r.outcome === "used_up" || r.outcome === "already_used") {
    return { outcome: r.outcome };
  }
  return { outcome: "error" };
}

export interface PromoBatch {
  id: string;
  name: string;
  discount_kind: DiscountKind;
  discount_value: number;
  uses_per_code: number;
  expires_at: string | null;
  is_active: boolean;
  created_at: string;
  code_count: number;
  /** Bookings using a code now (waiting for payment, in review or paid). */
  use_count: number;
  paid_count: number;
  discount_given_egp: number;
  /** Bookings that ever used one of its codes (a list with any can't be deleted). */
  ever_used_count: number;
  is_expired: boolean;
  /** Absent before upgrade-2026-12-29-staff-promo-codes.sql. */
  kind?: PromoKind;
  bus_price_egp?: number | null;
}

export interface PromoCodeRow {
  id: string;
  batch_id: string;
  code: string;
  is_active: boolean;
  created_at: string;
  use_count: number;
  ever_used_count: number;
  used_by: string | null;
}

/** null when the promo codes upgrade hasn't been run yet. */
export async function listPromoBatches(): Promise<PromoBatch[] | null> {
  const { data, error } = await adminClient().from("admin_promo_batches").select("*").order("created_at", { ascending: false });
  if (error) {
    log.error("promo.list_batches_failed", { error: error.message, code: error.code });
    return null;
  }
  return (data ?? []) as PromoBatch[];
}

export async function listPromoCodes(batchId: string): Promise<PromoCodeRow[]> {
  const { data, error } = await adminClient()
    .from("admin_promo_codes")
    .select("*")
    .eq("batch_id", batchId)
    .order("code", { ascending: true })
    .limit(5000);
  if (error) {
    log.error("promo.list_codes_failed", { error: error.message });
    return [];
  }
  return (data ?? []) as PromoCodeRow[];
}

type Outcome = { outcome: string; id?: string; count?: number; field?: string; codes?: string[] };

async function call(fn: string, args: Record<string, unknown>): Promise<Outcome> {
  const { data, error } = await adminClient().rpc(fn, args);
  if (error) {
    log.error("promo.rpc_failed", { fn, error: error.message });
    return { outcome: "error" };
  }
  return data as Outcome;
}

const batchData = (b: PromoBatchInput, expiresAt: string | null) => ({
  name: b.name,
  discount_kind: b.discount_kind,
  discount_value: b.discount_value,
  uses_per_code: b.uses_per_code,
  expires_at: expiresAt ?? "",
  is_active: b.is_active,
  kind: b.kind,
  bus_price_egp: b.bus_price_egp,
});

export async function createPromoBatch(adminId: string, b: PromoBatchInput, expiresAt: string | null, codes: string[]): Promise<Outcome> {
  // A database without the staff codes upgrade would ignore the kind and make
  // a free-entry code for students, so check first.
  if (b.kind === "staff") {
    const { error } = await adminClient().from("promo_batches").select("kind").limit(1);
    if (error) return { outcome: error.code === "42703" ? "staff_not_ready" : "error" };
  }
  return call("create_promo_batch", { p_admin_id: adminId, p_data: batchData(b, expiresAt), p_codes: codes });
}

export const addPromoCodes = (adminId: string, batchId: string, codes: string[]) =>
  call("add_promo_codes", { p_admin_id: adminId, p_batch_id: batchId, p_codes: codes });

export const updatePromoBatch = (adminId: string, batchId: string, b: PromoBatchInput, expiresAt: string | null) =>
  call("update_promo_batch", { p_admin_id: adminId, p_batch_id: batchId, p_data: batchData(b, expiresAt) });

export const deletePromoBatch = (adminId: string, batchId: string) =>
  call("delete_promo_batch", { p_admin_id: adminId, p_batch_id: batchId });

export const setPromoCodeActive = (adminId: string, codeId: string, active: boolean) =>
  call("set_promo_code_active", { p_admin_id: adminId, p_code_id: codeId, p_active: active });

export const deletePromoCode = (adminId: string, codeId: string) =>
  call("delete_promo_code", { p_admin_id: adminId, p_code_id: codeId });

/** One list's codes as CSV, to send to the school. */
export async function exportPromoCodesCsv(batchId: string): Promise<{ csv: string; name: string; count: number } | null> {
  const db = adminClient();
  const { data: batch } = await db.from("promo_batches").select("*").eq("id", batchId).maybeSingle();
  if (!batch) return null;
  const codes = await listPromoCodes(batchId);
  const discount = batch.kind === "staff" ? `Staff, bus EGP ${batch.bus_price_egp}` : batch.discount_kind === "percent" ? `${batch.discount_value}%` : `EGP ${batch.discount_value}`;
  const csv = toCsv(
    ["code", "list", "discount", "active", "uses", "used_by"],
    codes.map((c) => [c.code, batch.name, discount, c.is_active ? "yes" : "no", c.use_count, c.used_by ?? ""]),
  );
  return { csv, name: batch.name as string, count: codes.length };
}
