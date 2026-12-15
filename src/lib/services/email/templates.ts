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
  /** One QR for several days: each day's date, place and extras. Replaces date/venue when set. */
  days?: EmailDay[] | null;
}

export interface EmailDay {
  title: string;
  dateText: string | null;
  venueText: string | null;
  /** Faculty (workshop day). */
  detail?: string | null;
  transportText?: string | null;
}

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const copy = {
  en: {
    subjectNew: "Your Bousla ticket — {ref}",
    subjectResend: "Your Bousla ticket — {ref}",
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
    cta: "Open my ticket",
    ctaWithQr: "Open my ticket",
    qrCaption: "Show this QR code at the entrance",
    qrAlt: "Your Bousla entry QR code",
    faculty: "Faculty",
    oneQr: "One QR code for every day on your ticket.",
    whyWithQr: "This QR code is your entry ticket. Keep it private: each code works once. The button above opens your ticket page any time (change your bus, add a day), so keep this email and don’t forward it.",
    why: "The button above opens your ticket page any time, with no password. Keep this email and don’t forward it.",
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
    subjectNew: "تذكرتك في بوصلة — {ref}",
    subjectResend: "تذكرتك في بوصلة — {ref}",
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
    cta: "افتح تذكرتي",
    ctaWithQr: "افتح تذكرتي",
    qrCaption: "اعرض هذا الكود عند المدخل",
    qrAlt: "كود QR لدخول بوصلة",
    faculty: "الكلية",
    oneQr: "كود QR واحد لكل الأيام في تذكرتك.",
    whyWithQr: "هذا الكود هو تذكرة دخولك. احتفظ به لنفسك، فكل كود يعمل مرة واحدة. الزر أعلاه يفتح صفحة تذكرتك في أي وقت (لتغيير الباص أو إضافة يوم)، فاحتفظ بهذه الرسالة ولا تعِد إرسالها لأحد.",
    why: "الزر أعلاه يفتح صفحة تذكرتك في أي وقت بدون كلمة مرور. احتفظ بهذه الرسالة ولا تعِد إرسالها لأحد.",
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
  const label = (s: string) => `<div style="font-size:12px;text-transform:uppercase;letter-spacing:1px;color:#5b069f;">${esc(s)}</div>`;
  const singleHtml = `
<div style="height:12px;"></div>
${label(c.date)}
<div style="font-weight:bold;">${esc(date)}</div>
<div style="height:8px;"></div>
${label(c.venue)}
<div style="font-weight:bold;">${esc(venue)}</div>`;
  const days = d.days ?? [];
  const multi = days.length > 1;
  const daysHtml = days
    .map(
      (x) => `
<div style="height:14px;"></div>
<div style="font-family:${font};font-size:18px;font-weight:700;text-transform:uppercase;color:#1a0066;border-top:2px solid #ffbcff;padding-top:10px;">${esc(x.title)}</div>
${label(c.date)}<div style="font-weight:bold;">${esc(x.dateText ?? c.tba)}</div>
${label(c.venue)}<div style="font-weight:bold;">${esc(x.venueText ?? c.tba)}</div>${
        x.detail ? `\n${label(c.faculty)}<div style="font-weight:bold;">${esc(x.detail)}</div>` : ""
      }${x.transportText ? `\n${label(c.transport)}<div style="font-weight:bold;">${esc(x.transportText)}</div>` : ""}`,
    )
    .join("")
    .concat(`\n<div style="height:10px;"></div><div style="font-size:13px;color:#4e2a85;">${esc(c.oneQr)}</div>`);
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
${multi ? daysHtml : singleHtml}${
    !multi && d.directionsUrl
      ? `
<div style="margin-top:4px;"><a href="${esc(d.directionsUrl)}" style="color:#5b069f;font-weight:bold;text-decoration:underline;">&#128205; ${esc(c.directions)}</a></div>`
      : ""
  }${
    !multi && d.transportText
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
    ...(multi
      ? days.flatMap((x) => [
          "",
          x.title.toUpperCase(),
          `${c.date}: ${x.dateText ?? c.tba}`,
          `${c.venue}: ${x.venueText ?? c.tba}`,
          ...(x.detail ? [`${c.faculty}: ${x.detail}`] : []),
          ...(x.transportText ? [`${c.transport}: ${x.transportText}`] : []),
        ])
      : [
          `${c.date}: ${date}`,
          `${c.venue}: ${venue}`,
          ...(d.directionsUrl ? [`${c.directions}: ${d.directionsUrl}`] : []),
          ...(d.transportText ? [`${c.transport}: ${d.transportText}`] : []),
        ]),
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

export interface PaymentEmailData {
  locale: Locale;
  kind: "payment_pending" | "payment_rejected";
  name: string;
  /** "300 EGP" */
  amountText: string;
  /** "Workshop day + bus · Bousla Summit" */
  orderText: string;
  /** When the seat hold ends, already formatted; null = no deadline shown. */
  holdText: string | null;
  /** The organisers' note (payment_rejected). */
  note?: string | null;
  /** Why the payment was sent back (payment_rejected); replaces the generic intro. */
  reason?: "not_found" | "amount_short" | "unreadable" | "wrong_account" | "other" | null;
  /** The reference number the student gave ("not_found"). */
  reference?: string | null;
  /** What arrived and what is left to pay, formatted ("amount_short"). */
  receivedText?: string | null;
  remainingText?: string | null;
  instapay?: string | null;
  /** InstaPay "pay me" link (https only). */
  payLink?: string | null;
  dashboardUrl: string;
}

const payCopy = {
  en: {
    subjectPending: "Complete your Bousla booking — pay {amount}",
    subjectRejected: "Please send a new payment receipt — Bousla",
    hello: "Hi {name},",
    pending: "Your seats are held. Pay {amount} by InstaPay and upload a screenshot of the confirmation to get your QR ticket.",
    rejected: "We couldn’t confirm your payment from the receipt you sent. Please check the note below and upload a new screenshot.",
    booking: "Your booking",
    amount: "Amount",
    sendTo: "InstaPay to",
    holdUntil: "Seat held until",
    note: "From the organisers",
    cta: "Upload my receipt",
    payNow: "Pay {amount} with InstaPay",
    after: "We check receipts by hand, usually within a day, and email you your QR ticket.",
    ignore: "If you didn’t book with Bousla, you can ignore this email.",
    reasons: {
      not_found:
        "We couldn’t find a transfer with reference {reference} in our InstaPay account. Check the reference number on your InstaPay success screen and send it again.",
      amount_short: "We received {received} of {amount}. Please send the remaining {remaining} by InstaPay, then upload a screenshot of the new transfer.",
      unreadable: "We couldn’t read your screenshot. Please upload a clear, full screenshot of the InstaPay success screen.",
      wrong_account: "Your transfer didn’t reach our InstaPay account. Please send {amount} to the account below and upload the new screenshot.",
      other: "We couldn’t confirm your payment yet. Please check the note below and upload a new screenshot.",
    },
  },
  ar: {
    subjectPending: "أكمل حجزك في بوصلة — ادفع {amount}",
    subjectRejected: "من فضلك أرسل إيصال دفع جديد — بوصلة",
    hello: "أهلًا {name}،",
    pending: "مقاعدك محجوزة. ادفع {amount} عبر إنستاباي وارفع صورة شاشة التأكيد لتحصل على تذكرتك بكود QR.",
    rejected: "لم نتمكن من تأكيد الدفع من الإيصال الذي أرسلته. راجع الملاحظة بالأسفل وارفع صورة جديدة.",
    booking: "حجزك",
    amount: "المبلغ",
    sendTo: "التحويل عبر إنستاباي إلى",
    holdUntil: "المقعد محجوز حتى",
    note: "ملاحظة من المنظمين",
    cta: "ارفع الإيصال",
    payNow: "ادفع {amount} عبر إنستاباي",
    after: "نراجع الإيصالات يدويًا، عادةً خلال يوم، ونرسل لك تذكرتك بكود QR.",
    ignore: "إذا لم تحجز في بوصلة، يمكنك تجاهل هذه الرسالة.",
    reasons: {
      not_found: "لم نجد تحويلًا برقم المرجع {reference} في حساب إنستاباي الخاص بنا. راجع رقم المرجع في شاشة نجاح التحويل وأرسله مرة أخرى.",
      amount_short: "وصلنا {received} من {amount}. من فضلك حوّل المبلغ المتبقي {remaining} عبر إنستاباي، ثم ارفع صورة التحويل الجديد.",
      unreadable: "لم نتمكن من قراءة الصورة. من فضلك ارفع صورة واضحة وكاملة لشاشة نجاح التحويل في إنستاباي.",
      wrong_account: "تحويلك لم يصل إلى حساب إنستاباي الخاص بنا. من فضلك حوّل {amount} إلى الحساب الموضح بالأسفل وارفع صورة التحويل الجديد.",
      other: "لم نتمكن من تأكيد الدفع بعد. راجع الملاحظة بالأسفل وارفع صورة جديدة.",
    },
  },
} as const;

/** "Pay to confirm your seats" and "please send a new receipt" emails. */
export function renderPaymentEmail(d: PaymentEmailData): { subject: string; html: string; text: string } {
  const c = payCopy[d.locale];
  const tagline = copy[d.locale].tagline;
  const dir = d.locale === "ar" ? "rtl" : "ltr";
  const align = d.locale === "ar" ? "right" : "left";
  const font = "'Oswald','Arial Narrow',Arial,sans-serif";
  const vars = {
    name: d.name,
    amount: d.amountText,
    reference: d.reference ?? "",
    received: d.receivedText ?? "",
    remaining: d.remainingText ?? "",
  };
  const reason = d.kind === "payment_rejected" && d.reason ? d.reason : null;
  const subject = fill(d.kind === "payment_rejected" ? c.subjectRejected : c.subjectPending, vars);
  const payLink = d.payLink && /^https:\/\/[^\s"'<>]+$/.test(d.payLink) ? d.payLink : null;
  const intro = fill(reason ? c.reasons[reason] : d.kind === "payment_rejected" ? c.rejected : c.pending, vars);
  // A short payment: the button pays what is left.
  const payVars = reason === "amount_short" && d.remainingText ? { ...vars, amount: d.remainingText } : vars;
  const rows: [string, string][] = [
    [c.booking, d.orderText],
    [c.amount, d.amountText],
    ...(d.instapay ? ([[c.sendTo, d.instapay]] as [string, string][]) : []),
    ...(d.holdText ? ([[c.holdUntil, d.holdText]] as [string, string][]) : []),
  ];
  const label = (s: string) => `<div style="font-size:12px;text-transform:uppercase;letter-spacing:1px;color:#5b069f;">${esc(s)}</div>`;
  const html = `<!doctype html>
<html lang="${d.locale}" dir="${dir}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:#f4ecff;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4ecff;padding:24px 12px;">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:3px solid #1a0066;border-radius:18px;overflow:hidden;" dir="${dir}">
<tr><td style="background:#5b069f;background-image:linear-gradient(180deg,#ff7eff 0%,#5b069f 60%,#270099 100%);padding:28px 28px 22px;text-align:${align};">
<div style="font-family:${font};font-weight:700;font-size:34px;line-height:1;color:#ffbcff;letter-spacing:1px;">BOUSLA <span style="font-size:30px;">بوصلة</span></div>
<div style="font-family:${font};font-size:15px;color:#ffe3ff;margin-top:8px;text-transform:uppercase;letter-spacing:1px;">${esc(tagline)}</div>
</td></tr>
<tr><td style="padding:28px;font-family:Arial,Helvetica,sans-serif;color:#1a0066;font-size:16px;line-height:1.55;text-align:${align};">
<p style="margin:0 0 8px;font-weight:bold;">${esc(fill(c.hello, vars))}</p>
<p style="margin:0 0 20px;">${esc(intro)}</p>${
    d.note
      ? `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 16px;background:#fff0c2;border:2px solid #7a4a00;border-radius:14px;"><tr><td style="padding:14px 16px;">
${label(c.note)}<div style="font-weight:bold;">${esc(d.note)}</div></td></tr></table>`
      : ""
  }
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:2px dashed #5b069f;border-radius:14px;"><tr><td style="padding:16px 18px;">
${rows.map(([k, v], i) => `${i ? '<div style="height:8px;"></div>' : ""}${label(k)}<div style="font-weight:bold;">${esc(v)}</div>`).join("\n")}
</td></tr></table>
${
    payLink
      ? `<p style="margin:24px 0 0;text-align:center;">
<a href="${esc(payLink)}" style="display:inline-block;background:#1a0066;color:#ffbcff;border:3px solid #1a0066;border-radius:999px;padding:14px 26px;font-family:${font};font-weight:700;font-size:18px;text-decoration:none;text-transform:uppercase;">${esc(fill(c.payNow, payVars))}</a>
</p>`
      : ""
  }
<p style="margin:24px 0 8px;text-align:center;">
<a href="${esc(d.dashboardUrl)}" style="display:inline-block;background:#ffbcff;color:#1a0066;border:3px solid #1a0066;border-radius:999px;padding:14px 26px;font-family:${font};font-weight:700;font-size:18px;text-decoration:none;text-transform:uppercase;">${esc(c.cta)}</a>
</p>
<p style="margin:0 0 20px;font-size:13px;color:#4e2a85;text-align:center;">${esc(c.after)}</p>
<p style="margin:0;font-size:12px;color:#6b5a8e;">${esc(c.ignore)}</p>
</td></tr>
</table>
</td></tr></table>
</body></html>`;
  const text = [
    fill(c.hello, vars),
    "",
    intro,
    ...(d.note ? ["", `${c.note}: ${d.note}`] : []),
    "",
    ...rows.map(([k, v]) => `${k}: ${v}`),
    "",
    ...(payLink ? [`${fill(c.payNow, payVars)}: ${payLink}`] : []),
    `${c.cta}: ${d.dashboardUrl}`,
    c.after,
    "",
    c.ignore,
  ].join("\n");
  return { subject, html, text };
}
