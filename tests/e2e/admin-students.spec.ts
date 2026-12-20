import { expect, test } from "@playwright/test";

const PREVIEW = "/dev/admin-students-preview";

test.describe("admin: add, edit and delete students (preview)", () => {
  test("adding a student asks for the email, payment and consent", async ({ page }) => {
    await page.goto(`${PREVIEW}?view=add`);
    await page.getByTestId("day-summit").click();
    await page.getByTestId("bus-summit").locator("label").first().click();
    await expect(page.getByTestId("admin-payment")).toBeVisible();
    await page.getByRole("button", { name: "Add student" }).last().click();
    await expect(page.getByText("Enter a valid email address.")).toBeVisible();
    await expect(page.getByText("Please confirm to continue.")).toBeVisible();
  });

  test("a finished add links to the student's page", async ({ page }) => {
    await page.goto(`${PREVIEW}?view=add&result=done`);
    await page.getByTestId("day-summit").click();
    await page.getByTestId("bus-summit").locator("label").nth(1).click();
    await page.fill("#email", "mona@example.com");
    await page.fill("#fullName", "Mona Adel");
    await page.fill("#schoolName", "Seven Pillars");
    await page.locator("#schoolYear").selectOption("grade_11");
    await page.locator("#certificateType").selectOption("igcse");
    await page.locator("#governorate").selectOption("cairo");
    await page.locator('input[name="privacyAck"]').check();
    await page.getByRole("button", { name: "Add student" }).last().click();
    const done = page.getByTestId("admin-add-done");
    await expect(done).toContainText("Mona Adel is added");
    await expect(done.getByRole("link", { name: "Open their page" })).toHaveAttribute("href", /\/admin\/students\/[0-9a-f-]{36}$/);
  });

  test("an email that already has a booking points to that student", async ({ page }) => {
    await page.goto(`${PREVIEW}?view=add&as=parent&result=registered`);
    await page.fill("#email", "mona@example.com");
    await page.fill("#fullName", "Hoda Mostafa");
    await page.fill("#phone", "01012345678");
    await page.locator("#governorate").selectOption("cairo");
    await page.locator("#relation").selectOption("mother");
    await page.fill("#childName", "Mona Adel");
    await page.getByTestId("bus-summit").locator("label").nth(1).click();
    await page.locator('input[name="privacyAck"]').check();
    await page.getByRole("button", { name: "Add parent" }).click();
    await expect(page.getByText("already has a booking")).toBeVisible();
    await expect(page.getByRole("link", { name: "Open their page" })).toBeVisible();
  });

  test("editing details and the delete confirmation", async ({ page }) => {
    await page.goto(`${PREVIEW}?view=detail`);
    await page.getByTestId("edit-details").click();
    const form = page.getByTestId("edit-form");
    await expect(form.locator("#email")).toHaveValue("mona@example.com");
    await expect(form.getByRole("button", { name: "Save changes" })).toBeDisabled();
    await form.locator("#email").fill("not-an-email");
    await form.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("Enter a valid email address.")).toBeVisible();
    await form.locator("#email").fill("mona.adel@example.com");
    await form.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByTestId("student-details")).toContainText("old ticket link no longer works");

    await page.getByTestId("delete-student-button").click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText("can’t be undone");
    await dialog.getByRole("button", { name: "Delete for good" }).click();
    await expect(page.getByTestId("delete-student")).toContainText("was deleted");
  });
});
