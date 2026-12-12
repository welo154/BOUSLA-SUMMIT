import "server-only";
import { z } from "zod";

/**
 * Server-only configuration. Never import this from a client component.
 * Public, client-safe values live in `env-public.ts`.
 *
 * Validation is split by feature so one bad optional value can't take the
 * whole site down: `serverEnv()` covers Supabase + site settings (needed to
 * render pages); `ticketSecrets()` covers the ticket keys (needed only for
 * registration, QR display, scanning and rate limiting). CRON_SECRET is
 * checked only by the cron route.
 */
const serverSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.url(),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().min(20),
  SUPABASE_SECRET_KEY: z.string().min(20),
  NEXT_PUBLIC_SITE_URL: z.url(),
  EVENT_SLUG: z.string().regex(/^[a-z0-9-]{3,64}$/).default("bousla-summit"),
  WORKSHOP_EVENT_SLUG: z.string().regex(/^[a-z0-9-]{3,64}$/).default("bousla-workshop"),
  RESEND_API_KEY: z.string().optional(),
  EMAIL_FROM: z.string().optional(),
  EMAIL_REPLY_TO: z.string().optional(),
});

export type ServerEnv = z.infer<typeof serverSchema>;

const HINTS: Record<string, string> = {
  NEXT_PUBLIC_SUPABASE_URL: "your project URL, e.g. https://xxxx.supabase.co",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "the sb_publishable_... key",
  SUPABASE_SECRET_KEY: "the sb_secret_... key",
  NEXT_PUBLIC_SITE_URL: "e.g. http://localhost:3000",
  EVENT_SLUG: "lowercase letters, digits and dashes (default bousla-summit)",
  WORKSHOP_EVENT_SLUG: "lowercase letters, digits and dashes (default bousla-workshop)",
  TICKET_ENCRYPTION_KEY: "32 random bytes in base64 (44 characters). Run: npm run env:secrets",
  APP_HMAC_SECRET: "32 random bytes in base64 (44 characters). Run: npm run env:secrets",
};

function configError(fields: string[]): Error {
  // Only names and expected formats are reported — never values.
  const detail = fields.map((f) => `  - ${f}: ${HINTS[f] ?? "missing or invalid"}`).join("\n");
  return new Error(
    `Invalid or missing server configuration in .env.local:\n${detail}\nFix the file, then restart \`npm run dev\`. See .env.example.`,
  );
}

const clean = (v: string | undefined) => {
  if (v === undefined) return undefined;
  // Tolerate accidental surrounding quotes/whitespace from copy-paste.
  const t = v.trim().replace(/^(['"])(.*)\1$/, "$2").trim();
  return t === "" ? undefined : t;
};

let cached: ServerEnv | null = null;

export function serverEnv(): ServerEnv {
  if (cached) return cached;
  const parsed = serverSchema.safeParse({
    NEXT_PUBLIC_SUPABASE_URL: clean(process.env.NEXT_PUBLIC_SUPABASE_URL),
    // Accept legacy Supabase key names as fallbacks.
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: clean(
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    ),
    SUPABASE_SECRET_KEY: clean(process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY),
    NEXT_PUBLIC_SITE_URL: clean(process.env.NEXT_PUBLIC_SITE_URL),
    EVENT_SLUG: clean(process.env.EVENT_SLUG),
    WORKSHOP_EVENT_SLUG: clean(process.env.WORKSHOP_EVENT_SLUG),
    RESEND_API_KEY: clean(process.env.RESEND_API_KEY),
    EMAIL_FROM: clean(process.env.EMAIL_FROM),
    EMAIL_REPLY_TO: clean(process.env.EMAIL_REPLY_TO),
  });
  if (!parsed.success) throw configError([...new Set(parsed.error.issues.map((i) => i.path.join(".")))]);
  cached = parsed.data;
  return cached;
}

export interface TicketSecrets {
  encryptionKey: Buffer;
  hmacKey: Buffer;
}

let cachedSecrets: TicketSecrets | null = null;

/** The two 32-byte ticket keys, validated on first use. */
export function ticketSecrets(): TicketSecrets {
  if (cachedSecrets) return cachedSecrets;
  const decode = (name: "TICKET_ENCRYPTION_KEY" | "APP_HMAC_SECRET") => {
    const raw = clean(process.env[name]);
    if (!raw || !/^[A-Za-z0-9+/]+={0,2}$/.test(raw)) return null;
    const buf = Buffer.from(raw, "base64");
    return buf.length === 32 ? buf : null;
  };
  const encryptionKey = decode("TICKET_ENCRYPTION_KEY");
  const hmacKey = decode("APP_HMAC_SECRET");
  const bad = [!encryptionKey && "TICKET_ENCRYPTION_KEY", !hmacKey && "APP_HMAC_SECRET"].filter(Boolean) as string[];
  if (bad.length) throw configError(bad);
  cachedSecrets = { encryptionKey: encryptionKey!, hmacKey: hmacKey! };
  return cachedSecrets;
}

/** True when Supabase is configured; lets the public site render without a backend. */
export function isBackendConfigured(): boolean {
  return Boolean(
    clean(process.env.NEXT_PUBLIC_SUPABASE_URL) &&
      clean(process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) &&
      clean(process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY),
  );
}

export function isEmailConfigured(): boolean {
  return Boolean(clean(process.env.RESEND_API_KEY) && clean(process.env.EMAIL_FROM));
}
