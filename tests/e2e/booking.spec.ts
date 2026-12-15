import { expect, test } from "@playwright/test";

/*
 * Booking form against the dev preview (sample days, faculties and the
 * organisers' price list; no backend). Server-side pricing and seat rules
 * are covered by tests/db/booking.test.ts.
 */
test.describe("booking form (dev preview)", () => {
  test("prices the days, buses and both-days bundle as you pick", async ({ page }) => {
    await page.goto("/dev/register-preview");
    const total = page.getByTestId("booking-total");
    await expect(page.getByTestId("day-workshop")).toContainText("from EGP 250");
    await expect(page.getByTestId("day-summit")).toContainText("from EGP 100");

    await page.getByTestId("day-workshop").click();
    await expect(total).toHaveText("EGP 250");
    await page.getByTestId("bus-workshop").getByText("Yes, take the bus").click();
    await expect(total).toHaveText("EGP 300");

    await page.getByTestId("day-summit").click();
    await page.getByTestId("bus-summit").getByText("Yes, take the bus").click();
    await expect(total).toHaveText("EGP 400");
    await expect(page.getByTestId("booking-summary")).toContainText("you save EGP 50");
    await page.getByTestId("bus-summit").getByText("No, I’ll get there myself").click();
    await expect(total).toHaveText("EGP 350");
    await expect(page.getByRole("button", { name: "Reserve my seat · EGP 350" })).toBeVisible();
  });

  test("?day=workshop ticks the workshop day on arrival", async ({ page }) => {
    await page.goto("/dev/register-preview?day=workshop");
    await expect(page.getByTestId("day-workshop").locator("input[type=checkbox]")).toBeChecked();
    await expect(page.getByTestId("day-summit").locator("input[type=checkbox]")).not.toBeChecked();
    await expect(page.getByTestId("booking-total")).toHaveText("EGP 250");
    // Unknown values are ignored.
    await page.goto("/dev/register-preview?day=nope");
    await expect(page.getByTestId("day-workshop").locator("input[type=checkbox]")).not.toBeChecked();
  });

  test("asks for a day, a faculty and the grade before booking", async ({ page }) => {
    await page.goto("/dev/register-preview");
    await page.getByTestId("booking-form").locator("button[type=submit]").click();
    await expect(page.getByTestId("booking-form")).toContainText("Pick at least one day.");

    await page.getByTestId("day-workshop").click();
    await expect(page.getByTestId("faculty-option")).toHaveCount(3);
    // A full faculty can't be picked.
    await expect(page.getByTestId("faculty-option").nth(2).locator("input")).toBeDisabled();
    await page.getByTestId("booking-form").locator("button[type=submit]").click();
    await expect(page.getByTestId("booking-form")).toContainText("Choose a faculty.");
    await page.getByTestId("faculty-option").first().click();
    await expect(page.getByTestId("booking-form")).not.toContainText("Choose a faculty.");

    // Grades 10–12 only; certificate types are the five agreed ones.
    await expect(page.locator("#schoolYear option")).toHaveText(["Select…", /^Grade 9/, /^Grade 10/, /^Grade 11/, /^Grade 12/]);
    await expect(page.locator("#certificateType option")).toHaveCount(6);
  });

  test("asks for the email in the form, with no verification step", async ({ page }) => {
    await page.goto("/dev/register-preview");
    const email = page.getByLabel("Email address");
    await expect(email).toBeVisible();
    await expect(page.getByText("No account, password or code needed.")).toBeVisible();
    await page.getByTestId("booking-form").locator("button[type=submit]").click();
    await expect(page.locator("#email-error")).toHaveText("Enter a valid email address.");
    await email.fill("student@example.com");
    await page.getByTestId("booking-form").locator("button[type=submit]").click();
    await expect(page.locator("#email-error")).toHaveCount(0);
    // A signed-in student isn't asked again.
    await page.goto("/dev/register-preview?signed_in=1");
    await expect(page.getByLabel("Email address")).toHaveCount(0);
  });

  test("an already-registered email gets a visible answer next to the button", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/dev/register-preview?result=registered");
    await page.getByTestId("day-summit").click();
    await page.locator("[data-testid=bus-summit] input[value=no]").check({ force: true });
    await page.locator("#email").fill("mona@example.com");
    await page.locator("#fullName").fill("Mona Ali");
    await page.locator("#schoolName").fill("Cairo Language School");
    await page.locator("#schoolYear").selectOption("grade_11");
    await page.locator("#certificateType").selectOption("igcse");
    await page.locator("#governorate").selectOption("cairo");
    await page.locator("input[name=privacyAck]").check({ force: true });
    await page.getByTestId("booking-form").locator("button[type=submit]").click();
    const notice = page.getByTestId("email-registered");
    await expect(notice).toContainText("is already registered");
    await expect(notice).toBeInViewport();
    await expect(notice.getByRole("link", { name: "Open my ticket" })).toHaveAttribute("href", "/sign-in?next=%2Fdashboard");
  });

  test("works in Arabic on a phone without sideways scrolling", async ({ page, context }) => {
    await context.addCookies([{ name: "bousla_locale", value: "ar", url: "http://localhost:3100" }]);
    await page.setViewportSize({ width: 360, height: 760 });
    await page.goto("/dev/register-preview");
    await page.getByTestId("day-workshop").click();
    await page.getByTestId("day-summit").click();
    await expect(page.getByTestId("booking-total")).toHaveText("300 جنيه");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
