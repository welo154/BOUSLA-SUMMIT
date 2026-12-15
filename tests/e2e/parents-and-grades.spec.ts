import { expect, test } from "@playwright/test";

/*
 * Grade 9, parent tickets and pickup-point seat limits in the booking form
 * (dev preview, no backend). Server rules: tests/db/parents.test.ts.
 */
test.describe("grade 9 and parents (dev preview)", () => {
  test("grade 9 locks the workshop day and unticks it", async ({ page }) => {
    await page.goto("/dev/register-preview?day=workshop");
    const workshop = page.getByTestId("day-workshop").locator("input[type=checkbox]");
    await expect(workshop).toBeChecked();

    await page.locator("#schoolYear").selectOption("grade_9");
    await expect(page.getByTestId("workshop-locked")).toContainText("For grades 10–12");
    await expect(workshop).not.toBeChecked();
    await expect(workshop).toBeDisabled();

    // The summit still books for grade 9.
    await page.getByTestId("day-summit").click();
    await expect(page.getByTestId("booking-total")).toHaveText("EGP 100");

    // Back to grade 10: the workshop day opens again.
    await page.locator("#schoolYear").selectOption("grade_10");
    await expect(page.getByTestId("workshop-locked")).toHaveCount(0);
    await expect(workshop).toBeEnabled();
  });

  test("full pickup points can't be picked and nearly-full ones say so", async ({ page }) => {
    await page.goto("/dev/register-preview?day=summit");
    await page.getByTestId("bus-summit").getByText("Yes, take the bus").click();
    const select = page.locator("#summitPointId");
    await expect(select.locator("option", { hasText: "Maadi" })).toBeDisabled();
    await expect(select.locator("option", { hasText: "Maadi" })).toContainText("Full");
    await expect(select.locator("option", { hasText: "Heliopolis" })).toContainText("3 seats left");
  });

  test("parents get the summit only, their own questions and the same prices", async ({ page }) => {
    await page.goto("/dev/register-preview");
    await page.getByTestId("audience-tabs").getByRole("link", { name: "I’m a parent" }).click();
    await expect(page).toHaveURL(/as=parent/);
    await expect(page.getByRole("heading", { name: "Parent tickets" })).toBeVisible();
    await expect(page.getByTestId("day-workshop")).toHaveCount(0);
    await expect(page.getByTestId("parent-summit-only")).toBeVisible();
    await expect(page.getByTestId("booking-total")).toHaveText("EGP 100");
    await page.getByTestId("bus-summit").getByText("Yes, take the bus").click();
    await expect(page.getByTestId("booking-total")).toHaveText("EGP 150");

    // No school questions; the required parent ones show their errors on one submit.
    await expect(page.locator("#schoolName")).toHaveCount(0);
    await page.getByTestId("booking-form").locator("button[type=submit]").click();
    const form = page.getByTestId("booking-form");
    for (const id of ["relation", "childName", "childEmail", "phone"]) {
      await expect(page.locator(`#${id}`)).toHaveAttribute("aria-invalid", "true");
    }
    await expect(form).toContainText("Choose your pickup point.");
    // Optional questions are there but not required.
    await expect(page.getByTestId("parent-interests").locator("input")).toHaveCount(5);
    await expect(page.locator("#occupation")).not.toHaveAttribute("aria-invalid", "true");
  });

  test("tells a third parent the student already has two", async ({ page }) => {
    await page.goto("/dev/register-preview?as=parent&result=parent_limit");
    await page.locator("#email").fill("hoda@example.com");
    await page.locator("#fullName").fill("Hoda Ali");
    await page.locator("#phone").fill("01012345678");
    await page.locator("#governorate").selectOption("giza");
    await page.locator("#relation").selectOption("mother");
    await page.locator("#childName").fill("Mona Ali");
    await page.locator("#childEmail").fill("mona@example.com");
    await page.getByTestId("bus-summit").getByText("No, I’ll get there myself").click();
    await page.getByTestId("booking-form").getByText("I understand my details").click();
    await page.getByTestId("booking-form").locator("button[type=submit]").click();
    await expect(page.getByTestId("booking-form")).toContainText("Two parents are already registered for this student");
  });
});

test.describe("parent ticket and gate (dev previews)", () => {
  test("the ticket says Parent pass and who the parent comes with", async ({ page }) => {
    await page.goto("/dev/ticket-preview?variant=parent");
    await expect(page.getByTestId("ticket-pass-kind")).toHaveText("Parent pass");
    await expect(page.getByTestId("ticket-parent")).toContainText("Parent of Mona Ahmed");
    await page.goto("/dev/ticket-preview");
    await expect(page.getByTestId("ticket-pass-kind")).not.toHaveText("Parent pass");
    await expect(page.getByTestId("ticket-parent")).toHaveCount(0);
  });

  test("the scanner shows a parent as such", async ({ page }) => {
    await page.route("**/api/staff/lookup", (route) =>
      route.fulfill({
        json: { outcome: "valid", fullName: "Hoda Ali", reference: "BSL-7KQ4-M2XD", isParent: true, childName: "Mona Ahmed", days: ["summit"] },
      }),
    );
    await page.goto("/dev/scanner-preview");
    await page.getByPlaceholder("BSL-XXXX-XXXX").fill("BSL-7KQ4-M2XD");
    await page.getByPlaceholder("BSL-XXXX-XXXX").press("Enter");
    await expect(page.getByTestId("scan-parent")).toContainText("Parent of Mona Ahmed");
  });
});
