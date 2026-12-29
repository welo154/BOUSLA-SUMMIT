import { BadgeCheck, GraduationCap, Users } from "lucide-react";
import Link from "next/link";
import type { Dictionary } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/** "I'm a student" / "I'm a parent" switch for visitors. */
export function AudienceTabs({
  t,
  audience,
  preselect,
  base = "/register",
  labels,
}: {
  t: Dictionary;
  audience: "student" | "parent" | "staff";
  preselect?: string;
  /** Page the tabs link to (the dev preview uses its own). */
  base?: string;
  /** Other wording (the admin "add" page says Student / Parent). */
  labels?: { student: string; parent: string; nav: string; /** Adds the staff tab (admins only). */ staff?: string };
}) {
  const studentHref = preselect ? `${base}?day=${preselect}` : base;
  const tabs = [
    { key: "student", href: studentHref, label: labels?.student ?? t.parent.tabStudent, Icon: GraduationCap },
    { key: "parent", href: `${base}?as=parent`, label: labels?.parent ?? t.parent.tabParent, Icon: Users },
    ...(labels?.staff ? [{ key: "staff", href: `${base}?as=staff`, label: labels.staff, Icon: BadgeCheck }] : []),
  ];
  return (
    <nav aria-label={labels?.nav ?? t.parent.tabsLabel} className={cn("-mt-2 mb-8 grid gap-3", labels?.staff ? "grid-cols-3 max-sm:gap-2" : "grid-cols-2")} data-testid="audience-tabs">
      {tabs.map(({ key, href, label, Icon }) => {
        const current = audience === key;
        return (
          <Link
            key={key}
            href={href}
            aria-current={current ? "page" : undefined}
            className={cn(
              "flex items-center justify-center gap-2 rounded-2xl border-brand px-4 py-3 text-center font-display text-base font-bold uppercase transition-colors",
              labels?.staff && "max-sm:flex-col max-sm:gap-1 max-sm:px-2 max-sm:text-sm",
              current ? "bg-ink text-blush shadow-none" : "bg-white shadow-brutal-sm hover:bg-blush",
            )}
          >
            <Icon aria-hidden className="size-5" />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
