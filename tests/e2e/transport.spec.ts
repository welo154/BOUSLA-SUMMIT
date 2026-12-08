import { expect, test } from "@playwright/test";

test.describe("transport question (registration dev preview)", () => {
  test("is required, and asks for a pickup point only after 'yes'", async ({ page }) => {
    await page.goto("/dev/register-preview");
    const transport = page.getByTestId("transport-fields");
    await expect(transport).toContainText("Do you need transportation");
    await expect(page.getByLabel("Pickup point")).toHaveCount(0);

    await page.getByRole("button", { name: /get my free ticket/i }).click();
    await expect(transport).toContainText("Please tell us whether you need transportation.");

    await page.getByText("Yes, I need transportation").click();
    const select = page.getByLabel("Pickup point");
    await expect(select).toBeVisible();
    await page.getByRole("button", { name: /get my free ticket/i }).click();
    await expect(transport).toContainText("Choose your pickup point.");

    await select.selectOption({ label: "Nasr City" });
    await expect(transport).toContainText("In front of City Stars, Gate 1");
    await expect(transport).toContainText(/Pickup at 7:30/);

    await page.getByText("No, I’ll get there myself").click();
    await expect(page.getByLabel("Pickup point")).toHaveCount(0);
  });

  test("shows Arabic checkpoint names right-to-left", async ({ page, context }) => {
    await context.addCookies([{ name: "bousla_locale", value: "ar", url: "http://localhost:3100" }]);
    await page.goto("/dev/register-preview");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await page.getByText("نعم، أحتاج إلى مواصلات").click();
    const select = page.getByLabel("نقطة التجمع");
    await expect(select.locator("option")).toContainText(["التجمع الأول", "مدينتي", "المعادي"]);
  });

  test("ticket shows the pickup point", async ({ page }) => {
    await page.goto("/dev/ticket-preview");
    await expect(page.getByTestId("ticket-transport")).toContainText("Nasr City");
  });
});

test.describe("sign-in: already have a code", () => {
  test("asks for the email first, then opens the code screen without sending an email", async ({ page }) => {
    await page.goto("/sign-in");
    await page.getByTestId("have-code").click();
    await expect(page.getByText("Type your email first")).toBeVisible();
    await page.getByLabel("Email address").fill("student@example.com");
    await page.getByTestId("have-code").click();
    await expect(page.getByRole("heading", { name: /use the code you already have/i })).toBeVisible();
    await expect(page.getByLabel("6-digit code")).toBeVisible();
    await expect(page.getByTestId("resend-code")).toBeEnabled();
  });
});

test.describe("home page content from the portfolio", () => {
  test("shows the 7 zones, both days, speakers and partners", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("zones").locator("li")).toHaveCount(7);
    const programme = page.locator("#programme");
    await expect(programme).toContainText("Saturday, 30 January 2027");
    await expect(programme).toContainText("2:00 PM – 10:00 PM");
    await expect(page.getByTestId("speakers").locator("li")).toHaveCount(5);
    await expect(page.getByTestId("partners")).toContainText("University of Hertfordshire");
  });

  test("Arabic version is right-to-left with Arabic copy", async ({ page, context }) => {
    await context.addCookies([{ name: "bousla_locale", value: "ar", url: "http://localhost:3100" }]);
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.locator("#programme")).toContainText("يومان. اتجاه واحد.");
    await expect(page.getByTestId("zones")).toContainText("معمل الكليات");
  });
});
