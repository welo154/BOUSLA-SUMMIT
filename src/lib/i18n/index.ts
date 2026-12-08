import { ar } from "./ar";
import { en, type Dictionary } from "./en";
import type { Locale } from "../constants";

export type { Dictionary };

export const dictionaries: Record<Locale, Dictionary> = { en, ar };

export function getDictionary(locale: Locale): Dictionary {
  return dictionaries[locale];
}

/** Replaces `{name}` placeholders. */
export function fmt(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, k: string) => (k in vars ? String(vars[k]) : `{${k}}`));
}

export const dirFor = (locale: Locale) => (locale === "ar" ? "rtl" : "ltr");
