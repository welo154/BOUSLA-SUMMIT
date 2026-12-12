import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";

export function Card({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("rounded-[var(--radius-card)] border-brand bg-white shadow-brutal", className)} {...props} />;
}

type Tone = "info" | "success" | "warning" | "danger";

const toneClasses: Record<Tone, string> = {
  info: "bg-blush-50 text-ink",
  success: "bg-success-bg text-success",
  warning: "bg-warning-bg text-warning",
  danger: "bg-danger-bg text-danger",
};

const toneIcon: Record<Tone, ReactNode> = {
  info: <path d="M10 1.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17Zm.9 13.5H9.1V8.6h1.8V15Zm-.9-8.4a1.1 1.1 0 1 1 0-2.2 1.1 1.1 0 0 1 0 2.2Z" />,
  success: <path d="M10 1.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17Zm-1.3 12.3-3.8-3.8 1.3-1.3 2.5 2.5 5-5 1.3 1.3-6.3 6.3Z" />,
  warning: <path d="M10 1.8 1.2 17.5h17.6L10 1.8Zm.9 13.4H9.1v-1.8h1.8v1.8Zm0-3.3H9.1V7.4h1.8v4.5Z" />,
  danger: <path d="M10 1.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17Zm3.6 10.8-1.3 1.3L10 11.3l-2.3 2.3-1.3-1.3L8.7 10 6.4 7.7l1.3-1.3L10 8.7l2.3-2.3 1.3 1.3L11.3 10l2.3 2.3Z" />,
};

/** Status message with icon + text (never colour alone). */
export function Alert({
  tone = "info",
  title,
  children,
  className,
  live = false,
}: {
  tone?: Tone;
  title?: ReactNode;
  children?: ReactNode;
  className?: string;
  live?: boolean;
}) {
  return (
    <div
      role={live ? (tone === "danger" ? "alert" : "status") : undefined}
      className={cn("flex gap-3 rounded-xl border-brand p-4 shadow-brutal-sm", toneClasses[tone], className)}
    >
      <svg aria-hidden viewBox="0 0 20 20" className="mt-0.5 size-5 shrink-0" fill="currentColor">
        {toneIcon[tone]}
      </svg>
      <div className="min-w-0 text-sm leading-relaxed">
        {title ? <p className="font-display text-base font-semibold uppercase tracking-wide">{title}</p> : null}
        {children}
      </div>
    </div>
  );
}

const badgeTones = {
  active: "bg-success-bg text-success",
  checked_in: "bg-lavender text-ink",
  cancelled: "bg-warning-bg text-warning",
  revoked: "bg-danger-bg text-danger",
  pending_payment: "bg-amber/40 text-ink",
  neutral: "bg-blush-50 text-ink",
} as const;

export function Badge({
  tone = "neutral",
  className,
  ...props
}: ComponentProps<"span"> & { tone?: keyof typeof badgeTones }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border-2 border-ink px-2.5 py-0.5 font-display text-xs font-semibold uppercase tracking-wider",
        badgeTones[tone],
        className,
      )}
      {...props}
    />
  );
}
