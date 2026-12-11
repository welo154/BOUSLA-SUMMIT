import type { Locale } from "@/lib/constants";

export interface TicketEmailData {
  locale: Locale;
  name: string;
  reference: string;
  eventTitle: string;
  dateText: string | null;
  venueText: string | null;
  /** Pickup point summary or "own transport"; null/undefined = not shown. */
  transportText?: string | null;
  /** Google Maps directions to the venue; omitted = no link. */
  directionsUrl?: string | null;
  dashboardUrl: string;
  /** Content-ID of the inline QR PNG attachment; omitted = no QR in the email. */
  qrCid?: string | null;
  kind: "registration_confirmation" | "ticket_resend";
}

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const copy = {
  en: {
    subjectNew: "Your free Bousla Summit ticket — {ref}",
    subjectResend: "Your Bousla Summit ticket — {ref}",
    hello: "Hi {name},",
    intro: "You’re registered for {event}. Your ticket is ready.",
    introResend: "Here are your {event} ticket details again. Your ticket hasn’t changed.",
    reference: "Ticket reference",
    date: "Date",
    venue: "Venue",
    transport: "Transportation",
    ownTransport: "Own transport",
    directions: "Get directions on Google Maps",
    tba: "To be announced",
    cta: "Sign in to view your QR ticket",
    ctaWithQr: "Open your ticket online",
    qrCaption: "Show this QR code at the entrance",
    qrAlt: "Your Bousla Summit entry QR code",
    whyWithQr: "This QR code is your entry ticket. Keep it private: each code works once. You can also open it any time on the website.",
    why: "For your security, the QR code is shown only after you sign in with this email address.",
    stepsTitle: "At the entrance",
    steps: [
      "Open your ticket on your phone (or bring a printed copy).",
      "A staff member scans your QR code and checks your name.",
      "Once they approve entry, you’re in. Each ticket works once.",
    ],
    ignore: "If you didn’t register for Bousla, you can ignore this email.",
    tagline: "Find ur path. Shape ur future.",
  },
  ar: {
    subjectNew: "تذكرتك المجانية لقمة بوصلة — {ref}",
    subjectResend: "تذكرتك لقمة بوصلة — {ref}",
    hello: "أهلًا {name}،",
    intro: "تم تسجيلك في {event}. تذكرتك جاهزة.",
    introResend: "هذه تفاصيل تذكرتك في {event} مرة أخرى. تذكرتك لم تتغير.",
    reference: "رقم التذكرة",
    date: "التاريخ",
    venue: "المكان",
    transport: "المواصلات",
    ownTransport: "مواصلات خاصة",
    directions: "الاتجاهات على خرائط جوجل",
    tba: "سيُعلن لاحقًا",
    cta: "سجّل الدخول لعرض تذكرتك",
    ctaWithQr: "افتح تذكرتك على الموقع",
    qrCaption: "اعرض هذا الكود عند المدخل",
    qrAlt: "كود QR لدخول قمة بوصلة",
    whyWithQr: "هذا الكود هو تذكرة دخولك. احتفظ به لنفسك، فكل كود يعمل مرة واحدة. يمكنك أيضًا فتحه في أي وقت من الموقع.",
    why: "حفاظًا على أمانك، يظهر كود QR فقط بعد تسجيل الدخول بهذا البريد.",
    stepsTitle: "عند المدخل",
    steps: [
      "افتح تذكرتك على هاتفك (أو أحضر نسخة مطبوعة).",
      "يمسح أحد المنظمين الكود ويتحقق من اسمك.",
      "بعد موافقته على الدخول، تفضّل. كل تذكرة تعمل مرة واحدة.",
    ],
    ignore: "إذا لم تسجّل في بوصلة، يمكنك تجاهل هذه الرسالة.",
    tagline: "اكتشف طريقك. اصنع مستقبلك.",
  },
} as const;

const fill = (s: string, v: Record<string, string>) => s.replace(/\{(\w+)\}/g, (_, k: string) => v[k] ?? "");

/**
 * Branded confirmation email. When `qrCid` is set, the entry QR is shown
 * as an inline (CID) PNG attachment, which Gmail and Outlook display.
 */
/** Localised "own transport" label for callers building transportText. */
export const ownTransportLabel = (locale: Locale) => copy[locale].ownTransport;

export function renderTicketEmail(d: TicketEmailData): { subject: string; html: string; text: string } {
  const c = copy[d.locale];
  const dir = d.locale === "ar" ? "rtl" : "ltr";
  const align = d.locale === "ar" ? "right" : "left";
  const vars = { name: d.name, event: d.eventTitle, ref: d.reference };
  const subject = fill(d.kind === "ticket_resend" ? c.subjectResend : c.subjectNew, vars);
  const intro = fill(d.kind === "ticket_resend" ? c.introResend : c.intro, vars);
  const date = d.dateText ?? c.tba;
  const venue = d.venueText ?? c.tba;
  const font = "'Oswald','Arial Narrow',Arial,sans-serif";
  const cta = d.qrCid ? c.ctaWithQr : c.cta;
  const why = d.qrCid ? c.whyWithQr : c.why;
  const qrBlock = d.qrCid
    ? `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:24px 0 0;">
<tr><td align="center">
<img src="cid:${esc(d.qrCid)}" width="240" height="240" alt="${esc(c.qrAlt)}" style="display:block;width:240px;height:240px;border:3px solid #1a0066;border-radius:14px;background:#ffffff;">
<div style="font-family:${font};font-size:16px;font-weight:700;text-transform:uppercase;letter-spacing:1px;color:#1a0066;margin-top:10px;">${esc(c.qrCaption)}</div>
</td></tr></table>`
    : "";

  const html = `<!doctype html>
<html lang="${d.locale}" dir="${dir}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:#f4ecff;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4ecff;padding:24px 12px;">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:3px solid #1a0066;border-radius:18px;overflow:hidden;" dir="${dir}">
<tr><td style="background:#5b069f;background-image:linear-gradient(180deg,#ff7eff 0%,#5b069f 60%,#270099 100%);padding:28px 28px 22px;text-align:${align};">
<div style="font-family:${font};font-weight:700;font-size:34px;line-height:1;color:#ffbcff;letter-spacing:1px;">BOUSLA <span style="font-size:30px;">بوصلة</span></div>
<div style="font-family:${font};font-size:15px;color:#ffe3ff;margin-top:8px;text-transform:uppercase;letter-spacing:1px;">${esc(c.tagline)}</div>
</td></tr>
<tr><td style="padding:28px;font-family:Arial,Helvetica,sans-serif;color:#1a0066;font-size:16px;line-height:1.55;text-align:${align};">
<p style="margin:0 0 8px;font-weight:bold;">${esc(fill(c.hello, vars))}</p>
<p style="margin:0 0 20px;">${esc(intro)}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:2px dashed #5b069f;border-radius:14px;">
<tr><td style="padding:16px 18px;">
<div style="font-size:12px;text-transform:uppercase;letter-spacing:1px;color:#5b069f;">${esc(c.reference)}</div>
<div dir="ltr" style="font-family:'Courier New',monospace;font-size:24px;font-weight:bold;letter-spacing:2px;color:#1a0066;text-align:${align};">${esc(d.reference)}</div>
<div style="height:12px;"></div>
<div style="font-size:12px;text-transform:uppercase;letter-spacing:1px;color:#5b069f;">${esc(c.date)}</div>
<div style="font-weight:bold;">${esc(date)}</div>
<div style="height:8px;"></div>
<div style="font-size:12px;text-transform:uppercase;letter-spacing:1px;color:#5b069f;">${esc(c.venue)}</div>
<div style="font-weight:bold;">${esc(venue)}</div>${
    d.directionsUrl
      ? `
<div style="margin-top:4px;"><a href="${esc(d.directionsUrl)}" style="color:#5b069f;font-weight:bold;text-decoration:underline;">&#128205; ${esc(c.directions)}</a></div>`
      : ""
  }${
    d.transportText
      ? `
<div style="height:8px;"></div>
<div style="font-size:12px;text-transform:uppercase;letter-spacing:1px;color:#5b069f;">${esc(c.transport)}</div>
<div style="font-weight:bold;">${esc(d.transportText)}</div>`
      : ""
  }
</td></tr></table>${qrBlock}
<p style="margin:24px 0 8px;text-align:center;">
<a href="${esc(d.dashboardUrl)}" style="display:inline-block;background:#ffbcff;color:#1a0066;border:3px solid #1a0066;border-radius:999px;padding:14px 26px;font-family:${font};font-weight:700;font-size:18px;text-decoration:none;text-transform:uppercase;">${esc(cta)}</a>
</p>
<p style="margin:0 0 20px;font-size:13px;color:#4e2a85;text-align:center;">${esc(why)}</p>
<p style="margin:0 0 6px;font-weight:bold;">${esc(c.stepsTitle)}</p>
<ol style="margin:0 0 20px;padding-${d.locale === "ar" ? "right" : "left"}:20px;">${c.steps.map((s) => `<li style="margin-bottom:4px;">${esc(s)}</li>`).join("")}</ol>
<p style="margin:0;font-size:12px;color:#6b5a8e;">${esc(c.ignore)}</p>
</td></tr>
</table>
</td></tr></table>
</body></html>`;

  const text = [
    fill(c.hello, vars),
    "",
    intro,
    "",
    `${c.reference}: ${d.reference}`,
    `${c.date}: ${date}`,
    `${c.venue}: ${venue}`,
    ...(d.directionsUrl ? [`${c.directions}: ${d.directionsUrl}`] : []),
    ...(d.transportText ? [`${c.transport}: ${d.transportText}`] : []),
    "",
    `${cta}: ${d.dashboardUrl}`,
    why,
    "",
    `${c.stepsTitle}:`,
    ...c.steps.map((s, i) => `${i + 1}. ${s}`),
    "",
    c.ignore,
  ].join("\n");

  return { subject, html, text };
}
