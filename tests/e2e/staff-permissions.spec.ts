import { expect, test } from "@playwright/test";

test.describe("team permissions screen (dev preview)", () => {
  test("adds a member with ticks for each job; Full admin covers the others", async ({ page }) => {
    await page.goto("/dev/staff-preview");
    const add = page.getByRole("button", { name: "Add to team" });
    await expect(page.getByRole("heading", { name: "Your team (4)" })).toBeVisible();
    await page.getByLabel("Email").fill("new.helper@example.com");
    // "Scan tickets" is ticked by default; unticking everything disables Add.
    const scan = page.locator("#new-perm-staff");
    await expect(scan).toBeChecked();
    await scan.uncheck();
    await expect(add).toBeDisabled();
    await expect(page.getByText("Tick at least one.")).toBeVisible();
    await page.locator("#new-perm-admin").check();
    await expect(add).toBeEnabled();
    await expect(page.getByText("Included with Full admin").first()).toBeVisible();
  });

  test("you can't take Full admin away from yourself or remove yourself", async ({ page }) => {
    await page.goto("/dev/staff-preview");
    await expect(page.locator("#perm-00000000-0000-4000-8000-000000000001-admin")).toBeDisabled();
    const selfRow = page.locator("li", { hasText: "organiser@example.com" });
    await expect(selfRow.getByRole("button", { name: "Remove from team" })).toHaveCount(0);
    const otherRow = page.locator("li", { hasText: "door.team@example.com" });
    await expect(otherRow.getByRole("button", { name: "Remove from team" })).toBeVisible();
    // Changing a person's ticks shows Save.
    await page.locator("#perm-00000000-0000-4000-8000-000000000004-approver").check();
    await expect(otherRow.getByRole("button", { name: "Save changes" })).toBeVisible();
  });

  test("shows the one-time sign-in details ready to send", async ({ page }) => {
    await page.goto("/dev/staff-preview?added=1");
    await expect(page.getByText("Send these sign-in details")).toBeVisible();
    await expect(page.getByText("Kp7m-Q2xz-9TfR")).toBeVisible();
    const wa = page.getByRole("link", { name: "Send on WhatsApp" });
    const href = decodeURIComponent((await wa.getAttribute("href")) ?? "");
    expect(href).toContain("/admin-login");
    expect(href).toContain("mariam.gate@example.com");
    expect(href).toContain("Kp7m-Q2xz-9TfR");
  });
});
