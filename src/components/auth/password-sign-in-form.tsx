"use client";

import { LogIn } from "lucide-react";
import Link from "next/link";
import { useActionState } from "react";
import { passwordSignInAction, type PasswordSignInState } from "@/app/actions/auth";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/form-controls";
import type { Dictionary } from "@/lib/i18n";

/** Email + password sign-in for organisers and staff. */
export function PasswordSignInForm({ t, next }: { t: Dictionary; next: string }) {
  const [state, action, pending] = useActionState<PasswordSignInState, FormData>(passwordSignInAction, { status: "idle" });
  const error =
    state.status === "error"
      ? state.error === "rate_limited"
        ? t.auth.passwordRateLimited
        : state.error === "not_configured"
          ? t.common.notConfigured
          : t.auth.passwordInvalid
      : null;

  return (
    <form action={action} className="space-y-5" noValidate>
      <input type="hidden" name="next" value={next} />
      {error ? (
        <Alert tone="danger" live>
          {error}
        </Alert>
      ) : null}
      <Field id="email" label={t.auth.email}>
        <Input
          id="email"
          name="email"
          type="email"
          dir="ltr"
          autoComplete="username"
          required
          defaultValue={state.status === "error" ? state.email : ""}
          placeholder={t.auth.emailPlaceholder}
        />
      </Field>
      <Field id="password" label={t.auth.password}>
        <Input id="password" name="password" type="password" dir="ltr" autoComplete="current-password" required />
      </Field>
      <Button type="submit" className="w-full" disabled={pending}>
        <LogIn aria-hidden className="size-5" />
        {pending ? t.auth.passwordSigningIn : t.auth.passwordSignIn}
      </Button>
      <p className="text-sm text-ink/70">{t.auth.passwordNoPasswordYet}</p>
      <p className="text-sm">
        <Link href={`/sign-in?next=${encodeURIComponent(next)}`} className="font-semibold underline underline-offset-4">
          {t.auth.useEmailLink}
        </Link>
      </p>
    </form>
  );
}
