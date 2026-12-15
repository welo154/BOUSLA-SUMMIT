import { expect, test } from "@playwright/test";

/*
 * InstaPay payment checks, through /dev/payment-preview (no backend). The
 * upload endpoint is mocked; database rules are covered by tests/db.
 */

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

test.describe("student: transfer details with the screenshot", () => {
  test("asks for the reference, amount and sender, and normalises what was typed", async ({ page }) => {
    let sent: Record<string, string> | null = null;
    await page.route("**/api/receipts", async (route) => {
      const body = route.request().postDataBuffer()?.toString("latin1") ?? "";
      sent = {};
      for (const k of ["reference", "amount", "payerName"]) {
        const m = body.match(new RegExp(`name="${k}"\\r\\n\\r\\n([^\\r]*)`));
        if (m) sent[k] = m[1];
      }
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ outcome: "submitted" }) });
    });
    await page.goto("/dev/payment-preview?view=upload");
    const form = page.getByTestId("receipt-form");
    await expect(form.getByText("Transfer details")).toBeVisible();
    await expect(page.getByTestId("receipt-amount")).toHaveValue("350");

    // Nothing filled in: the screenshot is asked for first, then the fields.
    await page.getByTestId("receipt-submit").click();
    await expect(form.getByText("Upload a JPG, PNG or WebP image")).toBeVisible();
    await page.getByTestId("receipt-input").setInputFiles({ name: "receipt.png", mimeType: "image/png", buffer: PNG });
    await page.getByTestId("receipt-submit").click();
    await expect(form.getByText("Enter the reference number from the InstaPay success screen.")).toBeVisible();
    await expect(form.getByText("Enter the sender’s name as shown in InstaPay.")).toBeVisible();
    expect(sent).toBeNull();

    // Where is the reference? The guide opens in place.
    await page.getByTestId("reference-guide").locator("summary").click();
    await expect(page.getByTestId("reference-guide").getByText("Reference number", { exact: true })).toBeVisible();

    // A smaller amount is allowed but flagged.
    await page.getByTestId("receipt-amount").fill("300");
    await expect(form.getByText("That’s less than EGP 350")).toBeVisible();
    await page.getByTestId("receipt-amount").fill("٣٥٠");
    await expect(form.getByText("That’s less than")).toHaveCount(0);

    await page.getByTestId("receipt-reference").fill("ab12 c345-6789");
    await page.getByTestId("receipt-payer").fill("Ahmed Abdelrahman");
    await page.getByTestId("receipt-submit").click();
    await expect.poll(() => sent).not.toBeNull();
    expect(sent).toMatchObject({ reference: "ab12 c345-6789", payerName: "Ahmed Abdelrahman" });
  });

  test("explains a reference already used on another booking", async ({ page }) => {
    await page.route("**/api/receipts", (route) =>
      route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ outcome: "reference_used" }) }),
    );
    await page.goto("/dev/payment-preview?view=upload");
    await page.getByTestId("receipt-input").setInputFiles({ name: "receipt.png", mimeType: "image/png", buffer: PNG });
    await page.getByTestId("receipt-reference").fill("AB12C3456789");
    await page.getByTestId("receipt-payer").fill("Mona Ahmed");
    await page.getByTestId("receipt-submit").click();
    await expect(page.getByText("This reference number is already used for another booking.")).toBeVisible();
    await expect(page.getByTestId("receipt-reference")).toBeFocused();
  });

  test("shows what was sent while it is checked, and lets the student correct it", async ({ page }) => {
    await page.goto("/dev/payment-preview?view=review");
    const sent = page.getByTestId("payment-sent");
    await expect(sent.getByText("AB12C3456789")).toBeVisible();
    await expect(sent.getByText("Ahmed Abdelrahman")).toBeVisible();
    await page.getByRole("button", { name: "Correct the details or screenshot" }).click();
    await expect(page.getByTestId("receipt-reference")).toHaveValue("AB12C3456789");
    await expect(page.getByTestId("receipt-payer")).toHaveValue("Ahmed Abdelrahman");
  });

  test("a short payment asks only for the rest, with a new reference", async ({ page }) => {
    await page.goto("/dev/payment-preview?view=short");
    await expect(page.getByTestId("payment-title")).toHaveText("Part of the payment is missing");
    await expect(page.getByTestId("payment-reason")).toContainText("We received EGP 300 of EGP 350");
    await expect(page.getByTestId("payment-reason")).toContainText("remaining EGP 50");
    await expect(page.getByTestId("payment-amount")).toHaveText("EGP 50");
    await expect(page.getByTestId("receipt-amount")).toHaveValue("50");
    await expect(page.getByTestId("receipt-reference")).toHaveValue("");
  });

  test("transfer not found names the reference that was given (Arabic, RTL)", async ({ page, context }) => {
    await context.addCookies([{ name: "bousla_locale", value: "ar", url: "http://localhost:3100" }]);
    await page.goto("/dev/payment-preview?view=not-found");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByTestId("payment-title")).toHaveText("لم نجد تحويلك");
    await expect(page.getByTestId("payment-reason")).toContainText("AB12C3456798");
    await expect(page.getByTestId("receipt-reference")).toHaveAttribute("dir", "ltr");
  });
});

test.describe("admin: matching against the account", () => {
  test("shows the transfer details, warnings and history, and asks for the reviewer's own check", async ({ page }) => {
    await page.goto("/dev/payment-preview?view=admin");
    const cards = page.getByTestId("order-card");
    await expect(cards).toHaveCount(3);

    const clean = cards.nth(0);
    await expect(clean.getByTestId("order-transfer")).toContainText("AB12C3456789");
    await expect(clean.getByTestId("order-warnings")).toHaveCount(0);
    await clean.getByTestId("approve-order").click();
    await expect(clean.getByTestId("approve-form")).toContainText("type what you see there");
    await expect(clean.getByTestId("check-amount")).toBeVisible();
    await expect(clean.getByTestId("check-tail")).toBeVisible();

    const flagged = cards.nth(1);
    const warnings = flagged.getByTestId("order-warnings");
    await expect(warnings).toContainText("also given on 1 other booking");
    await expect(warnings).toContainText("same screenshot");
    await expect(warnings).toContainText("less than EGP 350");
    await flagged.getByTestId("order-history").locator("summary").click();
    await expect(flagged.getByTestId("order-history").getByRole("link")).toHaveCount(2);
    await flagged.getByTestId("reject-order").click();
    await expect(flagged.getByTestId("reject-submit")).toBeDisabled();
    await flagged.getByTestId("reject-reason").selectOption("amount_short");
    await expect(flagged.getByTestId("reject-received")).toBeVisible();
    await flagged.getByTestId("reject-reason").selectOption("duplicate");
    await expect(flagged.getByTestId("reject-submit")).toHaveText(/Cancel booking/);

    // Uploaded before references: no reference to match, so a note is asked for.
    const legacy = cards.nth(2);
    await expect(legacy.getByTestId("order-warnings")).toContainText("before reference numbers were required");
    await legacy.getByTestId("approve-order").click();
    await expect(legacy.getByTestId("check-tail")).toHaveCount(0);
    await expect(legacy.getByLabel("How did you check it?")).toBeVisible();
  });
});
