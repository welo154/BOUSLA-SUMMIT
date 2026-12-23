import { expect, test } from "@playwright/test";

/*
 * Fallbacks for a registration rush (no backend): the "email my link again"
 * button after registering, and the browser-side sign-in page that "Open my
 * ticket" falls back to.
 */
test("after registering, a student can ask for the ticket link again", async ({ page }) => {
  await page.goto("/dev/register-preview?as=parent&result=done_pay");
  await page.locator("#email").fill("hoda@example.com");
  await page.locator("#fullName").fill("Hoda Ali");
  await page.locator("#phone").fill("01012345678");
  await page.locator("#governorate").selectOption("giza");
  await page.locator("#relation").selectOption("mother");
  await page.locator("#childName").fill("Mona Ali");
  await page.getByTestId("bus-summit").getByText("No, I’ll get there myself").click();
  await page.getByTestId("booking-form").getByText("I understand my details").click();
  await page.getByTestId("booking-form").locator("button[type=submit]").click();
  const resend = page.getByTestId("resend-link");
  await expect(resend).toContainText("No email after a few minutes?");
  await resend.getByRole("button", { name: "Email my ticket link again" }).click();
  // No email provider in tests: the student is told it couldn't be sent, never left hanging.
  await expect(resend.getByRole("status")).toContainText("couldn’t send it right now");
});

test("the browser sign-in page clears the token and offers email sign-in when it can't finish", async ({ page }) => {
  await page.goto("/auth/continue#th=not-a-real-token");
  await expect(page.getByTestId("continue-failed")).toBeVisible();
  expect(page.url()).not.toContain("not-a-real-token");
  await expect(page.getByRole("link", { name: "Sign in with my email" })).toHaveAttribute("href", "/sign-in?next=%2Fdashboard");
});
