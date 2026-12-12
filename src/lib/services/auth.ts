import "server-only";
import type { User } from "@supabase/supabase-js";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { isBackendConfigured } from "@/lib/env";
import { log } from "@/lib/log";
import { safeNextPath } from "@/lib/security/request";
import { adminClient } from "@/lib/supabase/admin";
import { createUserClient } from "@/lib/supabase/server";

export interface Viewer {
  user: User;
  email: string;
  isStaff: boolean;
  isAdmin: boolean;
  /** Rides with a bus and shares its location (assigned in /admin/buses). */
  isBusModerator: boolean;
}

/** Verified current user (validated with Supabase Auth, not just the cookie). */
export const getCurrentUser = cache(async (): Promise<User | null> => {
  if (!isBackendConfigured()) return null;
  const supabase = await createUserClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) return null;
  return data.user;
});

/**
 * Roles come ONLY from public.user_roles (server-side, service role).
 * Never from user_metadata/app_metadata that a client could influence.
 */
export const getViewer = cache(async (): Promise<Viewer | null> => {
  const user = await getCurrentUser();
  if (!user || !user.email) return null;
  const { data, error } = await adminClient().from("user_roles").select("role").eq("user_id", user.id);
  if (error) {
    log.error("auth.roles_lookup_failed", { error: error.message });
    throw new Error("Could not load roles");
  }
  const roles = new Set((data ?? []).map((r) => r.role as string));
  return {
    user,
    email: user.email,
    isAdmin: roles.has("admin"),
    isStaff: roles.has("staff") || roles.has("admin"),
    isBusModerator: roles.has("bus_moderator"),
  };
});

export async function requireViewer(fallbackPath: string): Promise<Viewer> {
  const viewer = await getViewer();
  if (!viewer) {
    const requested = (await headers()).get("x-bousla-path");
    const target = requested?.startsWith(fallbackPath) ? safeNextPath(requested, fallbackPath) : fallbackPath;
    // Organiser and staff areas go to the password sign-in, which links to
    // the email-link flow for anyone without a password yet.
    const signIn = fallbackPath.startsWith("/admin") || fallbackPath.startsWith("/staff") ? "/admin-login" : "/sign-in";
    redirect(`${signIn}?next=${encodeURIComponent(target)}`);
  }
  return viewer;
}

export type Role = "staff" | "admin";

/** For server actions / route handlers: returns the viewer only if authorized. */
export async function authorize(role: Role): Promise<Viewer | null> {
  const viewer = await getViewer();
  if (!viewer) return null;
  if (role === "admin" && !viewer.isAdmin) return null;
  if (role === "staff" && !viewer.isStaff) return null;
  return viewer;
}
