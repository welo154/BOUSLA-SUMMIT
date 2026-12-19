"use client";

import { Loader2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/card";
import type { Dictionary } from "@/lib/i18n";
import { finishSignInInBrowser } from "@/lib/supabase/handoff";

/** Reads the one-time token from the fragment, signs in, opens the dashboard. */
export function ContinueSignIn({ t }: { t: Dictionary }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const token = new URLSearchParams(window.location.hash.slice(1)).get("th");
    // Drop the token from the address bar and history straight away.
    window.history.replaceState(null, "", window.location.pathname);
    let cancelled = false;
    void (async () => {
      const ok = token ? await finishSignInInBrowser(token) : false;
      if (cancelled) return;
      if (ok) window.location.replace("/dashboard");
      else setFailed(true);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (!failed) {
    return (
      <p className="flex items-center gap-2 text-lg" role="status" data-testid="continue-pending">
        <Loader2 aria-hidden className="size-5 animate-spin motion-reduce:animate-none" />
        {t.auth.continueWorking}
      </p>
    );
  }
  return (
    <div className="space-y-4" data-testid="continue-failed">
      <Alert tone="danger" live>
        {t.auth.continueFailed}
      </Alert>
      <Button asChild>
        <Link href="/sign-in?next=%2Fdashboard">{t.auth.continueSignIn}</Link>
      </Button>
    </div>
  );
}
