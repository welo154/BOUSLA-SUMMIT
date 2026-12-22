import { expect, test } from "@playwright/test";

test.describe("bus question (booking dev preview)", () => {
  test("is asked per booked day, and asks for a meeting point only after 'yes'", async ({ page }) => {
    await page.goto("/dev/register-preview");
    await expect(page.getByTestId("bus-summit")).toHaveCount(0);
    await page.getByTestId("day-summit").click();
    const bus = page.getByTestId("bus-summit");
    await expect(bus).toContainText("Bus from a meeting point on Bousla Summit?");
    await expect(page.getByLabel("Meeting point", { exact: true })).toHaveCount(0);

    await page.getByTestId("booking-form").locator("button[type=submit]").click();
    await expect(bus).toContainText("Please tell us whether you need transportation.");

    await bus.getByText("Yes, take the bus").click();
    const select = page.getByLabel("Meeting point", { exact: true });
    await expect(select).toBeVisible();
    await page.getByTestId("booking-form").locator("button[type=submit]").click();
    await expect(bus).toContainText("Choose your pickup point.");

    await select.selectOption({ label: "Nasr City · 7:30 am" });
    await expect(bus).toContainText("In front of City Stars, Gate 1");
    await expect(bus).toContainText(/Pickup at 7:30/);
    // The point is on the map (set in Admin → Buses): students get a Google Maps link.
    await expect(bus.getByTestId("pickup-map-link")).toHaveAttribute(
      "href",
      "https://www.google.com/maps/search/?api=1&query=30.0729,31.3459",
    );

    await bus.getByText("No, I’ll get there myself").click();
    await expect(page.getByLabel("Meeting point", { exact: true })).toHaveCount(0);
  });

  test("shows Arabic meeting points right-to-left", async ({ page, context }) => {
    await context.addCookies([{ name: "bousla_locale", value: "ar", url: "http://localhost:3100" }]);
    await page.goto("/dev/register-preview");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await page.getByTestId("day-workshop").click();
    await page.getByTestId("bus-workshop").getByText("نعم، سأركب الباص").click();
    const select = page.getByLabel("نقطة التجمّع");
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
    await expect(page.getByLabel("Code from the email")).toBeVisible();
    await expect(page.getByTestId("resend-code")).toBeEnabled();
  });
});

test.describe("home page content from the portfolio", () => {
  test("shows the 7 zones, both days, speakers and partners", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("zones").locator("li")).toHaveCount(7);
    const programme = page.locator("#programme");
    await expect(programme).toContainText("Saturday, 30 January 2027");
    await expect(programme).toContainText(/12:00 pm – 10:00 pm/i);
    await expect(page.getByTestId("speakers").locator("li")).toHaveCount(10);
    const partners = page.getByTestId("partners");
    await expect(partners.locator("li")).toHaveCount(9);
    await expect(partners).toContainText("University of Hertfordshire");
    await expect(partners).not.toContainText("DGtizers");
    await expect(page.getByTestId("community").locator("li")).toHaveCount(3);
    await expect(page.getByTestId("shuttle")).toContainText("Al Rehab Bus Stop");
  });

  test("Arabic version is right-to-left with Arabic copy", async ({ page, context }) => {
    await context.addCookies([{ name: "bousla_locale", value: "ar", url: "http://localhost:3100" }]);
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.locator("#programme")).toContainText("يومان. اتجاه واحد.");
    await expect(page.getByTestId("zones")).toContainText("معمل الكليات");
  });
});
