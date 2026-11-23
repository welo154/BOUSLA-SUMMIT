/**
 * Minimal structured logger that redacts personal data and secrets.
 * Never pass raw admission tokens; this is a safety net, not a licence.
 */
const SENSITIVE_KEY = /token|secret|password|authorization|cookie|email|phone|name|ciphertext|otp|code|hash/i;
const EMAIL_RE = /[^\s@"']+@[^\s@"']+\.[^\s@"']+/g;
const QR_RE = /BSL1:[A-Za-z0-9_-]{20,}/g;
const JWT_RE = /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g;

export function redact(value: unknown, depth = 0): unknown {
  if (depth > 5) return "[depth]";
  if (typeof value === "string") {
    return value.replace(QR_RE, "BSL1:[redacted]").replace(JWT_RE, "[jwt]").replace(EMAIL_RE, "[email]");
  }
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  if (value instanceof Error) return { name: value.name, message: redact(value.message, depth + 1) };
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [
        k,
        SENSITIVE_KEY.test(k) ? "[redacted]" : redact(v, depth + 1),
      ]),
    );
  }
  return value;
}

type Level = "info" | "warn" | "error";

function write(level: Level, event: string, data?: Record<string, unknown>) {
  const line = JSON.stringify({ level, event, ...(data ? (redact(data) as object) : {}), ts: new Date().toISOString() });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.info(line);
}

export const log = {
  info: (event: string, data?: Record<string, unknown>) => write("info", event, data),
  warn: (event: string, data?: Record<string, unknown>) => write("warn", event, data),
  error: (event: string, data?: Record<string, unknown>) => write("error", event, data),
};
