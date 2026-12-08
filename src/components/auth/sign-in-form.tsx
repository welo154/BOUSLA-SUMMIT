"use client";

import { KeyRound, MailCheck, RotateCw, Send } from "lucide-react";
import { useActionState, useEffect, useRef, useState } from "react";
import { requestSignInAction, verifyCodeAction, type SignInState } from "@/app/actions/auth";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/form-controls";
import { RESEND_CODE_SECONDS, waitMinutes } from "@/lib/auth-limits";
import { fmt, type Dictionary } from "@/lib/i18n";

type CodeScreen =
  | { kind: "sent"; email: string; next: string; waitSeconds: number }
  | { kind: "limited"; email: string; next: string; state: Extract<SignInState, { status: "limited" }> }
  | { kind: "manual"; email: string; next: string };

/** Counts down from `seconds` (restarts whenever `key` changes). */
function useCountdown(seconds: number, key: unknown): number {
  const [left, setLeft] = useState(seconds);
  const [prevKey, setPrevKey] = useState(key);
  if (prevKey !== key) {
    setPrevKey(key);
    setLeft(seconds);
  }
  useEffect(() => {
    if (left <= 0) return;
    const id = setTimeout(() => setLeft((s) => s - 1), 1000);
    return () => clearTimeout(id);
  }, [left]);
  return left;
}

/**
 * Email → magic link + one-time code. The "sent" message is identical for
 * new and existing accounts (no enumeration). When no new email can be sent
 * (cooldown, too many requests, provider quota) the student still reaches the
 * code screen, so a code they already received keeps working.
 */
export function SignInForm({ t, next }: { t: Dictionary; next: string }) {
  const [sendState, sendAction, sending] = useActionState<SignInState, FormData>(requestSignInAction, { status: "idle" });
  const [codeState, codeAction, verifying] = useActionState<SignInState, FormData>(verifyCodeAction, { status: "idle" });
  // The send result the user chose to leave (via "use a different email").
  const [dismissed, setDismissed] = useState<SignInState | null>(null);
  const [manual, setManual] = useState<{ email: string } | null>(null);
  const [email, setEmail] = useState("");
  const [needsEmail, setNeedsEmail] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);

  const fromSend: CodeScreen | null =
    dismissed === sendState
      ? null
      : sendState.status === "sent"
        ? { kind: "sent", email: sendState.email, next: sendState.next, waitSeconds: RESEND_CODE_SECONDS }
        : sendState.status === "limited"
          ? { kind: "limited", email: sendState.email, next: sendState.next, state: sendState }
          : null;
  const screen: CodeScreen | null = manual ? { kind: "manual", email: manual.email, next } : fromSend;

  const resendWait = useCountdown(
    screen?.kind === "sent" ? screen.waitSeconds : screen?.kind === "limited" ? screen.state.retryAfterSeconds : 0,
    screen?.kind === "manual" ? manual : sendState,
  );

  useEffect(() => {
    if (screen) headingRef.current?.focus();
  }, [screen?.kind, screen?.email]); // eslint-disable-line react-hooks/exhaustive-deps

  if (screen) {
    const codeError = codeState.status === "code_error" && codeState.email === screen.email ? codeState.error : null;
    const shownEmail = "⁨" + screen.email + "⁩";
    const limitText =
      screen.kind === "limited"
        ? screen.state.reason === "email_quota"
          ? fmt(t.auth.limitedQuota, { email: shownEmail, minutes: waitMinutes(screen.state.retryAfterSeconds) })
          : screen.state.reason === "too_many"
            ? fmt(t.auth.limitedTooMany, { email: shownEmail, minutes: waitMinutes(screen.state.retryAfterSeconds) })
            : fmt(t.auth.limitedCooldown, { email: shownEmail, seconds: screen.state.retryAfterSeconds })
        : null;

    return (
      <div className="space-y-5">
        <div className="flex items-start gap-3">
          {screen.kind === "sent" ? (
            <MailCheck aria-hidden className="mt-1 size-8 shrink-0 text-violet" />
          ) : (
            <KeyRound aria-hidden className="mt-1 size-8 shrink-0 text-violet" />
          )}
          <div>
            <h2 ref={headingRef} tabIndex={-1} className="font-display text-3xl font-bold uppercase outline-none">
              {screen.kind === "sent" ? t.auth.checkEmailTitle : t.auth.limitedTitle}
            </h2>
            {screen.kind === "sent" ? (
              <p className="mt-1 text-ink/80" role="status">
                {fmt(t.auth.checkEmailBody, { email: shownEmail })}
              </p>
            ) : null}
          </div>
        </div>

        {limitText ? (
          <Alert tone="warning" live>
            {limitText}
          </Alert>
        ) : null}

        <form action={codeAction} className="space-y-4" noValidate>
          <input type="hidden" name="email" value={screen.email} />
          <input type="hidden" name="next" value={screen.next} />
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

        <p className="text-sm text-ink/70">{t.auth.checkSpam}</p>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <form action={sendAction} onSubmit={() => setManual(null)}>
            <input type="hidden" name="email" value={screen.email} />
            <input type="hidden" name="next" value={screen.next} />
            <Button type="submit" size="sm" variant="outline" disabled={sending || resendWait > 0} data-testid="resend-code">
              <RotateCw aria-hidden />
              {resendWait > 0 ? fmt(t.auth.resendIn, { seconds: resendWait }) : sending ? t.auth.sending : t.auth.resendCode}
            </Button>
          </form>
          <button
            type="button"
            onClick={() => {
              setManual(null);
              setDismissed(sendState);
            }}
            className="min-h-11 font-display text-sm uppercase tracking-wide underline underline-offset-4"
          >
            {t.auth.useDifferentEmail}
          </button>
        </div>
      </div>
    );
  }

  const error = sendState.status === "error" ? sendState.error : null;
  const errorText =
    error === "invalid_email"
      ? t.validation.invalid_email
      : error === "not_configured"
        ? t.common.notConfigured
        : error === "generic"
          ? t.common.genericError
          : undefined;
  const emailError = error === "invalid_email" ? errorText : needsEmail ? t.auth.haveCodeNeedsEmail : undefined;

  return (
    <div className="space-y-4">
      <form action={sendAction} className="space-y-4" noValidate>
        <input type="hidden" name="next" value={next} />
        {error && error !== "invalid_email" ? (
          <Alert tone={error === "not_configured" ? "warning" : "danger"} live>
            {errorText}
          </Alert>
        ) : null}
        <Field id="email" label={t.auth.email} error={emailError}>
          <Input
            id="email"
            name="email"
            type="email"
            inputMode="email"
            autoComplete="email"
            dir="ltr"
            placeholder={t.auth.emailPlaceholder}
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              setNeedsEmail(false);
            }}
            aria-invalid={emailError ? true : undefined}
            aria-describedby={emailError ? "email-error" : undefined}
            required
            maxLength={254}
          />
        </Field>
        <Button type="submit" size="lg" className="w-full" disabled={sending}>
          <Send aria-hidden />
          {sending ? t.auth.sending : t.auth.sendLink}
        </Button>
      </form>
      <button
        type="button"
        data-testid="have-code"
        onClick={() => {
          const value = email.trim().toLowerCase();
          if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value)) {
            setNeedsEmail(true);
            return;
          }
          setManual({ email: value });
        }}
        className="inline-flex min-h-11 items-center gap-2 font-display text-sm uppercase tracking-wide underline underline-offset-4"
      >
        <KeyRound aria-hidden className="size-4" />
        {t.auth.haveCode}
      </button>
    </div>
  );
}
