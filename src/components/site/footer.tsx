import Link from "next/link";
import QRCode from "qrcode";
import { BouslaLogo } from "@/components/brand/logo";
import { organisers } from "@/content/site";
import { publicEnv } from "@/lib/env-public";
import { fmt } from "@/lib/i18n";
import { getI18n } from "@/lib/i18n/server";
import { getPublicEvent } from "@/lib/services/events";

export async function SiteFooter() {
  const { locale, t } = await getI18n();
  const { display } = await getPublicEvent();
  // Public, shareable QR → ONLY the public registration page (never a ticket).
  const registrationUrl = `${publicEnv.siteUrl}/register`;
  const qrSvg = await QRCode.toString(registrationUrl, {
    type: "svg",
    margin: 1,
    errorCorrectionLevel: "M",
    color: { dark: "#1a0066", light: "#ffbcff" },
  });

  return (
    <footer className="no-print border-t-[3px] border-ink bg-ink bg-dots-light text-blush">
      <div className="mx-auto grid max-w-7xl gap-10 px-4 py-14 sm:px-6 md:grid-cols-[1.4fr_1fr_auto]">
        <div>
          <BouslaLogo className="h-20 w-auto text-blush" />
          <p className="mt-4 font-display text-2xl uppercase tracking-wide">{t.common.tagline}</p>
          <p className="mt-4 text-sm text-blush/90">
            {fmt(t.footer.poweredBy, { name: organisers.poweredBy[locale] })}
            <br />
            {fmt(t.footer.sponsoredBy, { name: organisers.sponsor[locale] })}
          </p>
          <p className="mt-3 max-w-md text-sm text-blush/80">{t.footer.privacy}</p>
        </div>
        <div>
          <h2 className="font-display text-lg font-semibold uppercase tracking-wider text-amber">{t.footer.contact}</h2>
          <ul className="mt-3 space-y-2 text-sm">
            {display.contact_email ? (
              <li>
                <a className="ltr-iso underline underline-offset-4" href={`mailto:${display.contact_email}`}>
                  {display.contact_email}
                </a>
              </li>
            ) : null}
            {display.contact_phone ? (
              <li>
                <a className="ltr-iso underline underline-offset-4" href={`tel:${display.contact_phone.replace(/\s/g, "")}`}>
                  {display.contact_phone}
                </a>
              </li>
            ) : null}
            {!display.contact_email && !display.contact_phone ? <li className="text-blush/70">{t.common.tba}</li> : null}
            <li>
              <a
                className="ltr-iso underline underline-offset-4"
                href={`https://www.instagram.com/${organisers.instagram}/`}
                target="_blank"
                rel="noopener noreferrer"
              >
                {t.footer.instagram}: @{organisers.instagram}
              </a>
            </li>
            <li>
              <Link className="underline underline-offset-4" href="/#faq">
                {t.nav.faq}
              </Link>
            </li>
          </ul>
        </div>
        <figure className="w-40">
          <div
            className="overflow-hidden rounded-xl border-[3px] border-blush bg-blush p-1 [&_svg]:h-auto [&_svg]:w-full"
            role="img"
            aria-label={`${t.footer.publicQr}: ${registrationUrl}`}
            dangerouslySetInnerHTML={{ __html: qrSvg }}
          />
          <figcaption className="mt-2 text-xs leading-snug text-blush/85">
            <span className="block font-display text-sm uppercase tracking-wide text-blush">{t.footer.publicQr}</span>
            {t.footer.publicQrHint}
          </figcaption>
        </figure>
      </div>
      <div className="border-t border-blush/20 px-4 py-5 text-center text-xs text-blush/70">
        {fmt(t.footer.rights, { year: new Date().getFullYear() })}
      </div>
    </footer>
  );
}
