import { describe, expect, it } from "vitest";
import { escapeCsvCell, toCsv } from "@/lib/csv";
import { daysUntil, formatEventDate, fromCairoLocalInput, toCairoLocalInput } from "@/lib/format";
import { fmt } from "@/lib/i18n";
import { ar } from "@/lib/i18n/ar";
import { en } from "@/lib/i18n/en";
import { redact } from "@/lib/log";
import { ilikeOrFilter } from "@/lib/services/admin";
import { computeRegistrationState } from "@/lib/services/events";
import { safeNextPath } from "@/lib/security/request";
import { cn } from "@/lib/utils";

describe("CSV export", () => {
  it("neutralises spreadsheet formulas", () => {
    expect(escapeCsvCell("=HYPERLINK(\"http://evil\")")).toBe(`"'=HYPERLINK(""http://evil"")"`);
    for (const p of ["+1", "-1+2", "@SUM(A1)", "\tx", "\rx"]) expect(escapeCsvCell(p).startsWith(`"'`)).toBe(true);
    expect(escapeCsvCell("Normal, text")).toBe('"Normal, text"');
    expect(escapeCsvCell(null)).toBe('""');
  });

  it("produces a BOM-prefixed CRLF document with Arabic intact", () => {
    const csv = toCsv(["Name"], [["أحمد"], ["=1+1"]]);
    expect(csv.startsWith("﻿")).toBe(true);
    expect(csv).toBe('﻿"Name"\r\n"أحمد"\r\n"\'=1+1"\r\n');
  });
});

describe("dates in Africa/Cairo", () => {
  it("formats the date only when time is not confirmed", () => {
    const iso = "2027-02-04T22:00:00.000Z"; // 5 Feb 2027 00:00 Cairo
    expect(formatEventDate(iso, "en", false)).toMatch(/^Friday,? 5 February 2027$/);
    expect(formatEventDate(iso, "en", true)).toMatch(/^Friday,? 5 February 2027 · (00:00|12:00\s?am)$/i);
    expect(formatEventDate(iso, "ar", false)).toContain("2027");
    expect(formatEventDate(null, "en", false)).toBeNull();
  });

  it("converts datetime-local values as Cairo wall-clock time", () => {
    const iso = fromCairoLocalInput("2027-02-05T10:30");
    expect(iso).toBe("2027-02-05T08:30:00.000Z");
    expect(toCairoLocalInput(iso)).toBe("2027-02-05T10:30");
    expect(fromCairoLocalInput("")).toBeNull();
    expect(fromCairoLocalInput("nonsense")).toBeNull();
  });

  it("counts days to the event day", () => {
    expect(daysUntil("2027-02-04T22:00:00.000Z", new Date("2027-02-01T12:00:00Z"))).toBe(4);
    expect(daysUntil("2027-02-04T22:00:00.000Z", new Date("2027-02-05T08:00:00Z"))).toBe(0);
    expect(daysUntil("2027-02-04T22:00:00.000Z", new Date("2027-03-01T00:00:00Z"))).toBeNull();
  });
});

describe("i18n", () => {
  it("interpolates placeholders", () => {
    expect(fmt("Hi, {name}", { name: "Mona" })).toBe("Hi, Mona");
    expect(fmt("{a} {missing}", { a: 1 })).toBe("1 {missing}");
  });

  it("Arabic dictionary has every English key with the same placeholders", () => {
    const walk = (a: unknown, b: unknown, path: string) => {
      if (typeof a === "string") {
        expect(typeof b, path).toBe("string");
        const ph = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join();
        expect(ph(b as string), path).toBe(ph(a));
        return;
      }
      if (Array.isArray(a)) {
        expect(Array.isArray(b), path).toBe(true);
        expect((b as unknown[]).length, path).toBe(a.length);
        a.forEach((v, i) => walk(v, (b as unknown[])[i], `${path}[${i}]`));
        return;
      }
      for (const k of Object.keys(a as object)) walk((a as never)[k], (b as never)[k], `${path}.${k}`);
    };
    walk(en, ar, "dict");
  });
});

describe("log redaction", () => {
  it("removes tokens, emails and sensitive keys", () => {
    const out = JSON.stringify(
      redact({
        msg: "scan BSL1:abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ from a@b.co",
        email: "a@b.co",
        nested: { token_hash: "x", count: 3 },
      }),
    );
    expect(out).not.toContain("abcdefghij");
    expect(out).not.toContain("a@b.co");
    expect(out).toContain('"count":3');
  });
});

describe("safeNextPath", () => {
  it("only allows same-site relative paths", () => {
    expect(safeNextPath("/dashboard")).toBe("/dashboard");
    expect(safeNextPath("/admin/students?page=2")).toBe("/admin/students?page=2");
    for (const bad of ["https://evil.test", "//evil.test", "/\\evil.test", "javascript:alert(1)", "/x\r\nSet-Cookie:a", null, ""]) {
      expect(safeNextPath(bad)).toBe("/dashboard");
    }
  });
});

describe("registration state", () => {
  const ev = { registration_open: true, registration_opens_at: null, registration_closes_at: null };
  const now = new Date("2027-01-01T00:00:00Z");
  it("covers open, closed, not yet, sold out and unavailable", () => {
    expect(computeRegistrationState(ev, 5, now)).toEqual({ kind: "open" });
    expect(computeRegistrationState({ ...ev, registration_open: false }, 5, now)).toEqual({ kind: "closed" });
    expect(computeRegistrationState({ ...ev, registration_opens_at: "2027-01-02T00:00:00Z" }, 5, now).kind).toBe("not_yet");
    expect(computeRegistrationState({ ...ev, registration_closes_at: "2026-12-31T00:00:00Z" }, 5, now).kind).toBe("closed");
    expect(computeRegistrationState(ev, 0, now)).toEqual({ kind: "sold_out" });
    expect(computeRegistrationState(null, null, now)).toEqual({ kind: "unavailable" });
  });
});

describe("admin search filter", () => {
  it("quotes values and strips PostgREST/LIKE metacharacters", () => {
    expect(ilikeOrFilter(["full_name", "email"], 'Mo"na%_*\\')).toBe('full_name.ilike."%Mo na%",email.ilike."%Mo na%"');
    expect(ilikeOrFilter(["a"], "x),or(id.eq.1")).toBe('a.ilike."%x),or(id.eq.1%"');
  });
});

describe("cn", () => {
  it("keeps the brand font sizes next to a text colour, and lets a later size win", () => {
    expect(cn("text-mega text-blush")).toBe("text-mega text-blush");
    expect(cn("text-giant text-ink", "text-lg")).toBe("text-ink text-lg");
  });
});
