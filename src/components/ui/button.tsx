import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/** shadcn/ui-style button, customised: outlined, offset shadow, press-down. */
export const buttonVariants = cva(
  [
    "inline-flex items-center justify-center gap-2 whitespace-nowrap font-display font-semibold uppercase tracking-wide",
    "relative overflow-hidden border-brand rounded-full transition-[transform,box-shadow,background-color] duration-200 ease-[var(--ease-spring)] select-none",
    // Shine sweep on hover (decorative pseudo-element; disabled for reduced motion).
    "before:pointer-events-none before:absolute before:inset-y-0 before:start-0 before:w-1/3 before:-translate-x-[160%] before:skew-x-[-20deg] before:bg-white/45 motion-safe:before:transition-transform motion-safe:before:duration-700 motion-safe:hover:before:translate-x-[420%] rtl:before:translate-x-[160%] rtl:motion-safe:hover:before:-translate-x-[420%]",
    "disabled:pointer-events-none disabled:opacity-55 [&_svg]:size-5 [&_svg]:shrink-0",
    "motion-safe:hover:-translate-y-0.5 active:translate-y-0.5 active:shadow-none",
  ].join(" "),
  {
    variants: {
      variant: {
        primary: "bg-blush text-ink shadow-brutal-sm hover:bg-blush-200",
        dark: "bg-ink text-blush shadow-[calc(var(--dir)*3px)_3px_0_0_var(--color-blush)] hover:bg-indigo",
        outline: "bg-white text-ink shadow-brutal-sm hover:bg-blush-50",
        sunset: "bg-amber text-maroon shadow-brutal-sm hover:bg-[#ffcc33]",
        danger: "bg-danger text-white shadow-brutal-sm hover:bg-[#7d0014]",
        success: "bg-success text-white shadow-brutal-sm hover:bg-[#095c3a]",
        ghost: "border-transparent bg-transparent text-current shadow-none hover:bg-black/5 active:translate-y-0",
      },
      size: {
        sm: "min-h-10 px-4 text-sm",
        md: "min-h-12 px-6 text-base",
        lg: "min-h-14 px-8 text-lg",
        xl: "min-h-16 px-10 text-xl",
        icon: "size-12 p-0",
      },
    },
    defaultVariants: { variant: "primary", size: "md" },
  },
);

export interface ButtonProps extends ComponentProps<"button">, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export function Button({ className, variant, size, asChild = false, ...props }: ButtonProps) {
  const Comp = asChild ? Slot.Root : "button";
  return <Comp className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}
