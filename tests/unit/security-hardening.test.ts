import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const checkBotId = vi.fn();
vi.mock("botid/server", () => ({ checkBotId: () => checkBotId() }));
const headerMap = new Map<string, string>();
vi.mock("next/headers", () => ({ headers: async () => ({ get: (k: string) => headerMap.get(k) ?? null }) }));

const { isLikelyBot } = await import("@/lib/security/bot");
const { clientIp } = await import("@/lib/security/request");

describe("isLikelyBot", () => {
  beforeEach(() => {
    checkBotId.mockReset();
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("BOTID_DISABLED", "");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("never blocks outside Vercel (local dev, tests)", async () => {
    vi.stubEnv("VERCEL", "");
    checkBotId.mockResolvedValue({ isBot: true, bypassed: false });
    expect(await isLikelyBot("t")).toBe(false);
    expect(checkBotId).not.toHaveBeenCalled();
  });

  it("can be switched off with BOTID_DISABLED=1", async () => {
    vi.stubEnv("BOTID_DISABLED", "1");
    checkBotId.mockResolvedValue({ isBot: true, bypassed: false });
    expect(await isLikelyBot("t")).toBe(false);
  });

  it("blocks a bot verdict and lets humans through", async () => {
    checkBotId.mockResolvedValueOnce({ isBot: true, bypassed: false });
    expect(await isLikelyBot("t")).toBe(true);
    checkBotId.mockResolvedValueOnce({ isBot: false, bypassed: false });
    expect(await isLikelyBot("t")).toBe(false);
  });

  it("fails open when BotID errors", async () => {
    checkBotId.mockRejectedValue(new Error("down"));
    expect(await isLikelyBot("t")).toBe(false);
  });
});

describe("clientIp", () => {
  beforeEach(() => headerMap.clear());

  it("prefers the edge-set headers over a client-supplied x-forwarded-for", async () => {
    headerMap.set("x-forwarded-for", "6.6.6.6");
    headerMap.set("x-vercel-forwarded-for", "1.2.3.4");
    expect(await clientIp()).toBe("1.2.3.4");
    headerMap.delete("x-vercel-forwarded-for");
    headerMap.set("x-real-ip", "5.5.5.5");
    expect(await clientIp()).toBe("5.5.5.5");
  });

  it("falls back to x-forwarded-for, then unknown", async () => {
    headerMap.set("x-forwarded-for", "9.9.9.9, 10.0.0.1");
    expect(await clientIp()).toBe("9.9.9.9");
    headerMap.clear();
    expect(await clientIp()).toBe("unknown");
  });
});
