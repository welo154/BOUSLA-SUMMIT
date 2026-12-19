"use client";

import { createBrowserClient } from "@supabase/ssr";
import { publicEnv } from "@/lib/env-public";

/**
 * Finishes a sign-in the server handed over (see startSession): the browser
 * verifies the one-time token itself, from the student's own address, and
 * the session cookies land the same way a server sign-in sets them.
 */
export async function finishSignInInBrowser(tokenHash: string): Promise<boolean> {
  if (!publicEnv.supabaseUrl || !publicEnv.supabasePublishableKey || !tokenHash) return false;
  try {
    const supabase = createBrowserClient(publicEnv.supabaseUrl, publicEnv.supabasePublishableKey);
    const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: "magiclink" });
    return !error;
  } catch {
    return false;
  }
}
