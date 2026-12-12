import { expect, test, type Page, type Route } from "@playwright/test";
import { FAKE_VIDEO, QR_PAYLOAD } from "./global-setup";

/*
 * Scanner UI against Chromium's fake camera, which plays a generated video
 * containing a real Bousla QR code. Scanner API responses are mocked so each
 * server outcome can be exercised; the real endpoints are covered by the
 * database tests (atomicity) and access.spec.ts (authorization/CSRF).
 */
test.use({
  permissions: ["camera"],
  launchOptions: {
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", `--use-file-for-fake-video-capture=${FAKE_VIDEO}`],
  },
});

const person = { fullName: "Mona Ahmed", reference: "BSL-7KQ4-M2XD", schoolYear: "grade_11", checkedInAt: null };

interface Mock {
  lookup: (body: Record<string, string>) => Promise<void> | void | Record<string, unknown> | "abort" | number;
  approve?: (body: Record<string, string>) => Promise<void> | void | Record<string, unknown> | "abort" | number;
}

async function mockApi(page: Page, mock: Mock) {
  const calls = { lookup: [] as Record<string, string>[], approve: [] as Record<string, string>[] };
  const handle = (kind: "lookup" | "approve") => async (route: Route) => {
    const body = route.request().postDataJSON() as Record<string, string>;
    calls[kind].push(body);
    const fn = kind === "lookup" ? mock.lookup : mock.approve;
    const result = fn ? await fn(body) : undefined;
    if (result === "abort") return route.abort("internetdisconnected");
    if (typeof result === "number") return route.fulfill({ status: result, json: { error: "x" } });
    return route.fulfill({ json: result ?? {} });
  };
  await page.route("**/api/staff/lookup", handle("lookup"));
  await page.route("**/api/staff/approve", handle("approve"));
  return calls;
}

async function startScanning(page: Page) {
  await page.goto("/dev/scanner-preview");
  await page.getByRole("button", { name: "Enable camera" }).click();
}

test.describe("staff scanner", () => {
  test("decodes the QR, shows the student, and only records entry on explicit approval", async ({ page }) => {
    const calls = await mockApi(page, {
      lookup: () => ({ outcome: "valid", ...person }),
      approve: () => ({ outcome: "approved", ...person, checkedInAt: new Date().toISOString() }),
    });
    await startScanning(page);
    await expect(page.getByTestId("scan-valid")).toBeVisible({ timeout: 15_000 });
    expect(calls.lookup[0]).toEqual({ qr: QR_PAYLOAD, day: "summit" });
    await expect(page.getByTestId("scan-name")).toHaveText("Mona Ahmed");
    await expect(page.getByText("Check that this name matches")).toBeVisible();

    // Scanning alone never approves, and scanning is paused while a result shows.
    await page.waitForTimeout(1500);
    expect(calls.approve).toHaveLength(0);
    expect(calls.lookup).toHaveLength(1);

    await page.getByTestId("approve-entry").click();
    await expect(page.getByTestId("scan-approved")).toBeVisible();
    expect(calls.approve).toEqual([{ qr: QR_PAYLOAD, day: "summit" }]);
    await expect(page.getByTestId("approve-entry")).toHaveCount(0);

    await page.getByTestId("scan-next").click();
    await expect(page.getByTestId("scan-approved")).toHaveCount(0);
  });

  test("ticket revoked between scan and approval fails approval", async ({ page }) => {
    await mockApi(page, {
      lookup: () => ({ outcome: "valid", ...person }),
      approve: () => ({ outcome: "revoked", ...person }),
    });
    await startScanning(page);
    await page.getByTestId("approve-entry").click({ timeout: 15_000 });
    await expect(page.getByTestId("scan-revoked")).toBeVisible();
    await expect(page.getByTestId("scan-approved")).toHaveCount(0);
  });

  test("already checked-in shows the original time and no approve button", async ({ page }) => {
    await mockApi(page, { lookup: () => ({ outcome: "already_checked_in", ...person, checkedInAt: "2027-02-05T08:15:00Z" }) });
    await startScanning(page);
    await expect(page.getByTestId("scan-already")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("scan-already")).toContainText("10:15");
    await expect(page.getByTestId("approve-entry")).toHaveCount(0);
  });

  for (const [outcome, testId] of [
    ["invalid", "scan-invalid"],
    ["cancelled", "scan-cancelled"],
    ["revoked", "scan-revoked"],
    ["wrong_event", "scan-wrong-event"],
  ] as const) {
    test(`shows a distinct ${outcome} state`, async ({ page }) => {
      await mockApi(page, { lookup: () => ({ outcome, ...(outcome === "invalid" || outcome === "wrong_event" ? {} : person) }) });
      await startScanning(page);
      await expect(page.getByTestId(testId)).toBeVisible({ timeout: 15_000 });
      await expect(page.getByTestId("approve-entry")).toHaveCount(0);
    });
  }

  test("network failure during approval is never shown as success", async ({ page }) => {
    await mockApi(page, { lookup: () => ({ outcome: "valid", ...person }), approve: () => "abort" });
    await startScanning(page);
    await page.getByTestId("approve-entry").click({ timeout: 15_000 });
    await expect(page.getByTestId("scan-error-offline")).toBeVisible();
    await expect(page.getByTestId("scan-error-offline")).toContainText("Nothing was recorded");
    await expect(page.getByTestId("scan-approved")).toHaveCount(0);
    // Staff can retry approval once back online.
    await expect(page.getByTestId("approve-entry")).toBeVisible();
  });

  test("server error is reported distinctly", async ({ page }) => {
    await mockApi(page, { lookup: () => 500 });
    await startScanning(page);
    await expect(page.getByTestId("scan-error-server")).toBeVisible({ timeout: 15_000 });
  });

  test("manual reference lookup validates and uses the same flow", async ({ page }) => {
    const calls = await mockApi(page, {
      lookup: () => ({ outcome: "valid", ...person }),
      approve: () => ({ outcome: "approved", ...person }),
    });
    await page.goto("/dev/scanner-preview");
    await page.getByPlaceholder("BSL-XXXX-XXXX").fill("nope");
    await page.getByRole("button", { name: "Look up" }).click();
    await expect(page.getByText("Enter a reference like")).toBeVisible();
    expect(calls.lookup).toHaveLength(0);

    await page.getByPlaceholder("BSL-XXXX-XXXX").fill("bsl-7kq4-m2xd");
    await page.getByRole("button", { name: "Look up" }).click();
    await expect(page.getByTestId("scan-valid")).toBeVisible();
    expect(calls.lookup[0]).toEqual({ reference: "bsl-7kq4-m2xd", day: "summit" });
    await page.getByTestId("approve-entry").click();
    await expect(page.getByTestId("scan-approved")).toBeVisible();
    expect(calls.approve[0]).toEqual({ reference: "bsl-7kq4-m2xd", day: "summit" });
  });

  test("scans for the chosen day and shows the days, faculty and bus on the ticket", async ({ page }) => {
    const calls = await mockApi(page, {
      lookup: () => ({ outcome: "valid", ...person, days: ["workshop", "summit"], facultyEn: "Engineering", facultyAr: "الهندسة", needsTransport: true, pickupEn: "Maadi" }),
    });
    await page.goto("/dev/scanner-preview");
    await page.getByTestId("scan-day").getByText("Workshop day").click();
    await page.getByPlaceholder("BSL-XXXX-XXXX").fill("BSL-7KQ4-M2XD");
    await page.getByRole("button", { name: "Look up" }).click();
    await expect(page.getByTestId("scan-valid")).toBeVisible();
    expect(calls.lookup[0]).toEqual({ reference: "BSL-7KQ4-M2XD", day: "workshop" });
    await expect(page.getByTestId("scan-valid-for")).toHaveText("Workshop day + Bousla Summit");
    await expect(page.getByTestId("scan-faculty")).toHaveText("Engineering");
    await expect(page.getByTestId("scan-valid")).toContainText("Maadi");

    // The door's day is remembered on this device.
    await page.reload();
    await expect(page.getByTestId("scan-day").getByRole("radio", { name: /Workshop day/ })).toBeChecked();
  });

  test("an unpaid booking and a ticket for the other day can't be admitted", async ({ page }) => {
    let n = 0;
    await mockApi(page, {
      lookup: () => (n++ === 0 ? { outcome: "unpaid", ...person } : { outcome: "wrong_event", ...person, days: ["summit"] }),
    });
    await page.goto("/dev/scanner-preview");
    await page.getByPlaceholder("BSL-XXXX-XXXX").fill("BSL-7KQ4-M2XD");
    await page.getByRole("button", { name: "Look up" }).click();
    await expect(page.getByTestId("scan-unpaid")).toContainText("Not paid yet");
    await expect(page.getByTestId("approve-entry")).toHaveCount(0);

    await page.getByTestId("scan-next").click();
    await page.getByPlaceholder("BSL-XXXX-XXXX").fill("BSL-7KQ4-M2XD");
    await page.getByRole("button", { name: "Look up" }).click();
    await expect(page.getByTestId("scan-wrong-day")).toContainText("This ticket is for: Bousla Summit.");
    await expect(page.getByTestId("scan-name")).toHaveText("Mona Ahmed");
    await expect(page.getByTestId("approve-entry")).toHaveCount(0);
  });

  test("camera tracks stop when leaving the page", async ({ page }) => {
    await mockApi(page, { lookup: () => ({ outcome: "invalid" }) });
    await page.addInitScript(() => {
      const w = window as unknown as { __tracks: MediaStreamTrack[] };
      w.__tracks = [];
      const orig = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async (c) => {
        const s = await orig(c);
        w.__tracks.push(...s.getTracks());
        return s;
      };
    });
    await startScanning(page);
    await expect(page.getByRole("button", { name: "Stop camera" })).toBeVisible({ timeout: 15_000 });
    await page.getByRole("button", { name: "Stop camera" }).click();
    const states = await page.evaluate(() => (window as unknown as { __tracks: MediaStreamTrack[] }).__tracks.map((t) => t.readyState));
    expect(states.length).toBeGreaterThan(0);
    expect(states.every((s) => s === "ended")).toBe(true);
  });
});

test.describe("staff scanner camera failures", () => {
  test("camera permission denied shows guidance and manual lookup", async ({ browser }) => {
    const context = await browser.newContext({ permissions: [] });
    const page = await context.newPage();
    await page.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("denied", "NotAllowedError"));
    });
    await page.goto("/dev/scanner-preview");
    await page.getByRole("button", { name: "Enable camera" }).click();
    await expect(page.getByText("Camera permission denied")).toBeVisible();
    await expect(page.getByRole("button", { name: "Look up" })).toBeVisible();
    await context.close();
  });

  test("no camera available is reported", async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("none", "NotFoundError"));
    });
    await page.goto("/dev/scanner-preview");
    await page.getByRole("button", { name: "Enable camera" }).click();
    await expect(page.getByText("No camera available")).toBeVisible();
    await context.close();
  });

  test("scanner is usable one-handed at phone width (Arabic)", async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 360, height: 740 } });
    await context.addCookies([{ name: "bousla_locale", value: "ar", url: "http://localhost:3100" }]);
    const page = await context.newPage();
    await page.goto("/dev/scanner-preview");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    const btn = await page.getByRole("button", { name: "تشغيل الكاميرا" }).boundingBox();
    expect(btn!.height).toBeGreaterThanOrEqual(44);
    await context.close();
  });
});
