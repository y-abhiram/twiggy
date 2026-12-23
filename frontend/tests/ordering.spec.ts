import { test, expect } from "@playwright/test";

test("demo browse → safe cart → MCP preview → explicit yes → order", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /Good food/ })).toBeVisible();
  await page
    .getByRole("button", { name: "Explore the demo", exact: true })
    .click();
  await expect(page.locator(".restaurant-card").first()).toBeVisible();
  await page.locator(".restaurant-card").first().click();
  await expect(page.locator(".menu-modal")).toBeVisible();
  await page
    .locator(".menu-item")
    .first()
    .getByRole("button", { name: "Add", exact: true })
    .click();
  await expect(page.locator(".cart-item")).toHaveCount(1);
  await page.getByRole("button", { name: "Close menu" }).click();
  await page.getByRole("button", { name: "Review your order" }).click();
  await expect(
    page.getByRole("button", { name: "Yes, confirm order" }),
  ).toBeVisible();
  await expect(page.locator(".inline-preview")).toBeVisible();
  await page.getByRole("button", { name: "Yes, confirm order" }).click();
  await expect(page.locator(".message-text").last()).toContainText(
    "Order placed!",
  );
  await page.getByRole("button", { name: "Your orders", exact: false }).click();
  await expect(page.locator(".order-card")).toHaveCount(1);
  await page.screenshot({
    path: "../reports/desktop-order.png",
    fullPage: true,
  });
});

test("provider selection and persistent profile preferences", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByLabel("AI provider")).toBeVisible();
  await page.getByLabel("AI provider").selectOption("gemini");
  await expect(page.getByLabel("AI provider")).toHaveValue("gemini");
  await page.getByLabel("AI provider").selectOption("openai");
  await expect(page.getByLabel("AI provider")).toHaveValue("openai");
  await page.getByRole("button", { name: "Preferences", exact: true }).click();
  await page.getByLabel("Diet", { exact: true }).selectOption("jain");
  await page.getByRole("button", { name: "Peanut", exact: true }).click();
  await page.getByRole("button", { name: "Save preferences" }).click();
  await expect(page.locator(".profile-modal")).not.toBeVisible();
  await page.getByRole("button", { name: "Preferences", exact: true }).click();
  await expect(page.getByLabel("Diet", { exact: true })).toHaveValue("jain");
  await expect(
    page.getByRole("button", { name: "Peanut", exact: true }),
  ).toHaveClass("checked");
});

test("mobile layout has no horizontal overflow", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByLabel("Message Genie")).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBeTruthy();
  await page.getByRole("button", { name: "Open cart", exact: true }).click();
  await expect(page.locator(".cart-mobile-open")).toBeVisible();
  await page.getByRole("button", { name: "Close cart", exact: true }).click();
  await page.screenshot({ path: "../reports/mobile-home.png", fullPage: true });
});
