"use client";

import { MailCheck, Send } from "lucide-react";
import { useActionState, useEffect, useRef, useState } from "react";
import { requestSignInAction, verifyCodeAction, type SignInState } from "@/app/actions/auth";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/form-controls";
import { fmt, type Dictionary } from "@/lib/i18n";

/**
 * Email → magic link + 6-digit code. The "sent" message is identical for
 * new and existing accounts (no enumeration).
 */
export function SignInForm({ t, next }: { t: Dictionary; next: string }) {
  const [sendState, sendAction, sending] = useActionState<SignInState, FormData>(requestSignInAction, { status: "idle" });
  const [codeState, codeAction, verifying] = useActionState<SignInState, FormData>(verifyCodeAction, { status: "idle" });
  // The "sent" result the user chose to leave (via "use a different email").
  const [dismissed, setDismissed] = useState<SignInState | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const sent = sendState.status === "sent" && dismissed !== sendState ? sendState : null;

  useEffect(() => {
    if (sent) headingRef.current?.focus();
  }, [sent]);

  if (sent) {
    const codeError = codeState.status === "code_error" && codeState.email === sent.email ? codeState.error : null;
    return (
      <div className="space-y-5">
        <div className="flex items-start gap-3">
          <MailCheck aria-hidden className="mt-1 size-8 shrink-0 text-violet" />
          <div>
            <h2 ref={headingRef} tabIndex={-1} className="font-display text-3xl font-bold uppercase outline-none">
              {t.auth.checkEmailTitle}
            </h2>
            <p className="mt-1 text-ink/80" role="status">
              {fmt(t.auth.checkEmailBody, { email: "⁨" + sent.email + "⁩" })}
            </p>
          </div>
        </div>
        <form action={codeAction} className="space-y-4" noValidate>
          <input type="hidden" name="email" value={sent.email} />
          <input type="hidden" name="next" value={sent.next} />
          <Field id="code" label={t.auth.code} error={codeError ? (codeError === "rate_limited" ? t.common.rateLimited : t.auth.invalidCode) : undefined}>
            <Input
              id="code"
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]*"
              maxLength={8}
              dir="ltr"
              className="text-center font-display text-2xl tracking-[0.4em]"
              aria-invalid={codeError ? true : undefined}
              aria-describedby={codeError ? "code-error" : undefined}
              required
            />
          </Field>
          <Button type="submit" className="w-full" disabled={verifying}>
            {verifying ? t.auth.verifying : t.auth.verify}
          </Button>
        </form>
        <button
          type="button"
          onClick={() => setDismissed(sendState)}
          className="min-h-11 font-display text-sm uppercase tracking-wide underline underline-offset-4"
        >
          {t.auth.useDifferentEmail}
        </button>
      </div>
    );
  }

  const error = sendState.status === "error" ? sendState.error : null;
  const errorText =
    error === "invalid_email"
      ? t.validation.invalid_email
      : error === "rate_limited"
        ? t.common.rateLimited
        : error === "not_configured"
          ? t.common.notConfigured
          : error === "generic"
            ? t.common.genericError
            : undefined;

  return (
    <form action={sendAction} className="space-y-4"
      noValidate
    >
      <input type="hidden" name="next" value={next} />
      {error && error !== "invalid_email" ? (
        <Alert tone={error === "not_configured" ? "warning" : "danger"} live>
          {errorText}
        </Alert>
      ) : null}
      <Field id="email" label={t.auth.email} error={error === "invalid_email" ? errorText : undefined}>
        <Input
          id="email"
          name="email"
          type="email"
          inputMode="email"
          autoComplete="email"
          dir="ltr"
          placeholder={t.auth.emailPlaceholder}
          defaultValue={sendState.status === "error" ? sendState.email : undefined}
          aria-invalid={error === "invalid_email" ? true : undefined}
          aria-describedby={error === "invalid_email" ? "email-error" : undefined}
          required
          maxLength={254}
        />
      </Field>
      <Button type="submit" size="lg" className="w-full" disabled={sending}>
        <Send aria-hidden />
        {sending ? t.auth.sending : t.auth.sendLink}
      </Button>
    </form>
  );
}
