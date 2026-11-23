import { ShieldX } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type { Dictionary } from "@/lib/i18n";

export function AccessDenied({ t }: { t: Dictionary }) {
  return (
    <div className="mx-auto max-w-lg px-4 py-16">
      <Card className="p-8 text-center">
        <ShieldX aria-hidden className="mx-auto size-12 text-danger" />
        <h1 className="mt-3 font-display text-3xl font-bold uppercase">{t.common.accessDenied}</h1>
        <p className="mt-2 text-ink/80">{t.common.accessDeniedBody}</p>
        <Button asChild variant="outline" className="mt-6">
          <Link href="/dashboard">{t.common.dashboard}</Link>
        </Button>
      </Card>
    </div>
  );
}
