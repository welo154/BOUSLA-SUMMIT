"use client";

import { Download, Share, SquarePlus, X } from "lucide-react";
import { Dialog } from "radix-ui";
import { useState, useSyncExternalStore } from "react";
import { Sticker } from "@/components/brand/stickers";
import { Button } from "@/components/ui/button";
import type { Dictionary } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { promptInstall, useInstallMode } from "./install-store";

type PwaText = Dictionary["pwa"];

/** iPhone/iPad: Safari has no install prompt, so explain the Share sheet. */
function IosInstallDialog({ t, open, onOpenChange }: { t: PwaText; open: boolean; onOpenChange: (o: boolean) => void }) {
  const icons = [Share, SquarePlus, Download];
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-ink/60 backdrop-blur-[2px]" />
        <Dialog.Content
          data-testid="ios-install-dialog"
          className="fixed inset-x-3 bottom-3 z-50 mx-auto max-w-md rounded-[var(--radius-card)] border-brand bg-white p-6 shadow-brutal-lg sm:inset-x-auto sm:start-1/2 sm:top-1/2 sm:bottom-auto sm:w-full sm:-translate-y-1/2 sm:ltr:-translate-x-1/2 sm:rtl:translate-x-1/2"
        >
          <Dialog.Title className="font-display text-2xl font-bold uppercase">{t.iosTitle}</Dialog.Title>
          <Dialog.Description className="mt-2 text-ink/80">{t.iosIntro}</Dialog.Description>
          <ol className="mt-4 space-y-3">
            {t.iosSteps.map((step, i) => {
              const Icon = icons[i] ?? Download;
              return (
                <li key={step} className="flex items-start gap-3">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-full border-2 border-ink bg-blush">
                    <Icon aria-hidden className="size-5" />
                  </span>
                  <span className="pt-1.5">{step}</span>
                </li>
              );
            })}
          </ol>
          <Dialog.Close asChild>
            <Button className="mt-6 w-full">{t.close}</Button>
          </Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function useInstallAction() {
  const mode = useInstallMode();
  const [iosOpen, setIosOpen] = useState(false);
  const install = () => {
    if (mode === "ios") setIosOpen(true);
    else if (mode === "prompt") void promptInstall();
  };
  return { mode, install, iosOpen, setIosOpen };
}

/** Compact "Install app" button for the mobile menu. Renders nothing when the browser can't install. */
export function InstallAppButton({ t, className }: { t: PwaText; className?: string }) {
  const { mode, install, iosOpen, setIosOpen } = useInstallAction();
  if (!mode) return null;
  return (
    <>
      <Button type="button" variant="dark" size="sm" className={cn("w-full", className)} onClick={install} data-testid="install-app-button">
        <Download aria-hidden />
        {t.installApp}
      </Button>
      {mode === "ios" ? <IosInstallDialog t={t} open={iosOpen} onOpenChange={setIosOpen} /> : null}
    </>
  );
}

const DISMISS_KEY = "bousla:install-card-dismissed";
const dismissListeners = new Set<() => void>();
function readDismissed() {
  try {
    return localStorage.getItem(DISMISS_KEY) === "1";
  } catch {
    return false;
  }
}

/** Ticket-page card: "Get the Bousla app". Hidden once installed, in the app, or after Hide. */
export function InstallAppCard({ t, className }: { t: PwaText; className?: string }) {
  const { mode, install, iosOpen, setIosOpen } = useInstallAction();
  const dismissed = useSyncExternalStore(
    (cb) => {
      dismissListeners.add(cb);
      return () => dismissListeners.delete(cb);
    },
    readDismissed,
    () => true,
  );
  if (!mode || dismissed) return null;
  const hide = () => {
    try {
      localStorage.setItem(DISMISS_KEY, "1");
    } catch {}
    dismissListeners.forEach((l) => l());
  };
  return (
    <section
      aria-labelledby="install-app-title"
      data-testid="install-app-card"
      className={cn("no-print relative overflow-hidden rounded-[var(--radius-card)] border-brand bg-poster p-6 text-blush-50 shadow-brutal", className)}
    >
      <button
        type="button"
        onClick={hide}
        aria-label={t.dismiss}
        className="absolute end-3 top-3 inline-flex size-9 items-center justify-center rounded-full text-blush-50/90 hover:bg-white/10"
      >
        <X aria-hidden className="size-5" />
      </button>
      <div className="flex items-start gap-4">
        <Sticker icon="compass" className="w-14 shrink-0" rotate={-8} />
        <div className="min-w-0 pe-6">
          <h2 id="install-app-title" className="font-display text-2xl font-bold uppercase text-blush">
            {t.cardTitle}
          </h2>
          <p className="mt-1 text-blush-50/90">{t.cardBody}</p>
        </div>
      </div>
      <Button type="button" variant="sunset" className="mt-5 w-full sm:w-auto" onClick={install}>
        <Download aria-hidden />
        {mode === "ios" ? t.howToInstall : t.installNow}
      </Button>
      <p className="mt-3 text-sm text-blush-50/80">{t.installedNote}</p>
      {mode === "ios" ? <IosInstallDialog t={t} open={iosOpen} onOpenChange={setIosOpen} /> : null}
    </section>
  );
}
