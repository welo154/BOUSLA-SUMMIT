import "server-only";
import { checkBotId } from "botid/server";
import { log } from "@/lib/log";

/**
 * True when Vercel BotID classifies the current request as an automated
 * client. Only enforced on Vercel (BotID needs the platform's request
 * context); locally and in tests it always returns false. Fails open on any
 * BotID error so an outage can never block real students from signing in or
 * registering, and can be switched off with BOTID_DISABLED=1.
 */
export async function isLikelyBot(action: string): Promise<boolean> {
  if (process.env.VERCEL !== "1" || process.env.BOTID_DISABLED === "1") return false;
  try {
    const verdict = await checkBotId();
    if (verdict.isBot && !verdict.bypassed) {
      log.warn("security.bot_blocked", { action });
      return true;
    }
    return false;
  } catch (err) {
    log.error("security.botid_unavailable", { action, error: err instanceof Error ? err.message : "unknown" });
    return false;
  }
}
