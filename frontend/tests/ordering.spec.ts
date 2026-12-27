import { test, expect, type Page } from "@playwright/test";
const API = process.env.PLAYWRIGHT_API_URL || "http://localhost:8000";
async function addFirstDish(page: Page) {
  await page.locator(".restaurant-card .cover-link").first().click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page
    .locator(".dish-card:not(.restricted)")
    .first()
    .getByRole("button", { name: "Add", exact: true })
    .click();
  await expect(page.locator(".menu-cart-bar")).toBeVisible();
  await page.getByRole("button", { name: "Close menu", exact: true }).click();
}
async function openCheckout(page: Page) {
  await page.getByRole("button", { name: /Open cart,/ }).click();
  await page.getByRole("button", { name: /Continue to checkout/ }).click();
  const address = page.getByRole("dialog", { name: "Delivery address" });
  if (await address.isVisible()) {
    await address
      .getByLabel("Complete address")
      .fill("Flat 7, MG Road, near Central Metro, Bengaluru");
    await address
      .getByRole("button", { name: "Save delivery address", exact: true })
      .click();
  }
  await expect(
    page.getByRole("heading", { name: "Let’s make it a meal." }),
  ).toBeVisible();
}
async function getOrders(page: Page) {
  const token = await page.evaluate(() => localStorage.getItem("twiggy_token"));
  const response = await page.request.get(API + "/api/orders", {
    headers: { Authorization: `Bearer ${token}` },
  });
  return (await response.json()).orders;
}

test("customer browses anonymously, checks out, and receives live delivery updates", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator(".restaurant-card").first()).toBeVisible();
  expect(
    await page.evaluate(() => localStorage.getItem("twiggy_token")),
  ).toBeNull();
  await addFirstDish(page);
  await openCheckout(page);
  expect(await getOrders(page)).toHaveLength(0);
  await page.screenshot({
    path: "../reports/customer-checkout.png",
    fullPage: true,
  });
  await page
    .getByRole("button", { name: "Yes, confirm order", exact: true })
    .click();
  const tracking = page.getByRole("dialog", { name: /Track order/ });
  await expect(tracking).toBeVisible();
  await expect(
    tracking.getByRole("heading", { name: "Your order is in!" }),
  ).toBeVisible();
  expect(await getOrders(page)).toHaveLength(1);
  await page.screenshot({
    path: "../reports/customer-tracking.png",
    fullPage: true,
  });
  await expect(
    tracking.getByRole("heading", { name: "The kitchen has your order" }),
  ).toBeVisible({ timeout: 26000 });
});

test("customer preferences persist and all three model providers can be selected", async ({
  page,
}) => {
  await page.goto("/");
  await page.locator(".preferences-link").click();
  const account = page.getByRole("dialog", {
    name: "Your account & preferences",
  });
  await account.getByLabel("Diet", { exact: true }).selectOption("jain");
  await account.getByRole("button", { name: "Peanut", exact: true }).click();
  await account
    .getByRole("button", { name: "Save preferences", exact: true })
    .click();
  await expect(account).not.toBeVisible();
  await page.reload();
  await page.locator(".preferences-link").click();
  await expect(page.getByLabel("Diet", { exact: true })).toHaveValue("jain");
  await expect(
    page.getByRole("button", { name: "Peanut", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await page
    .getByRole("button", { name: "Close preferences", exact: true })
    .click();
  await page.locator(".genie-nav").click();
  const dropdown = page.getByLabel("AI provider");
  for (const provider of ["groq", "gemini", "openai"]) {
    await dropdown.selectOption(provider);
    await expect(dropdown).toHaveValue(provider);
  }
  await page.screenshot({
    path: "../reports/customer-genie.png",
    fullPage: true,
  });
});

test("saved restaurants survive reload", async ({ page }) => {
  await page.goto("/");
  const card = page.locator(".restaurant-card").first();
  await card.locator(".save-btn").click();
  await expect(card.locator(".save-btn")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page
    .locator(".desktop-nav")
    .getByRole("button", { name: "Saved", exact: true })
    .click();
  await expect(page.locator(".restaurant-card")).toHaveCount(1);
  await page.reload();
  await page
    .locator(".desktop-nav")
    .getByRole("button", { name: "Saved", exact: true })
    .click();
  await expect(page.locator(".restaurant-card")).toHaveCount(1);
});

test("switching restaurants requires explicit cart replacement", async ({
  page,
}) => {
  await page.goto("/");
  await addFirstDish(page);
  await page.locator(".restaurant-card .cover-link").nth(1).click();
  await page
    .locator(".dish-card:not(.restricted)")
    .first()
    .getByRole("button", { name: "Add", exact: true })
    .click();
  const confirm = page.getByRole("dialog", { name: "Start a new cart?" });
  await expect(confirm).toBeVisible();
  await confirm
    .getByRole("button", { name: "Keep my current cart", exact: true })
    .click();
  await expect(confirm).not.toBeVisible();
  await page
    .locator(".dish-card:not(.restricted)")
    .first()
    .getByRole("button", { name: "Add", exact: true })
    .click();
  await confirm.getByRole("button", { name: /Yes, start a new cart/ }).click();
  await expect(confirm).not.toBeVisible();
  await expect(page.locator(".menu-cart-bar")).toBeVisible();
});

test("above ₹2000 requires a second approval and never orders on the first yes", async ({
  page,
}) => {
  await page.goto("/");
  await addFirstDish(page);
  const token = await page.evaluate(() => localStorage.getItem("twiggy_token"));
  const cart = await (
    await page.request.get(API + "/api/cart", {
      headers: { Authorization: `Bearer ${token}` },
    })
  ).json();
  await page.request.post(API + "/api/cart/items", {
    headers: { Authorization: `Bearer ${token}` },
    data: { dish_id: cart.items[0].dish_id, quantity: 30, operation: "set" },
  });
  await page.reload();
  await openCheckout(page);
  await page
    .getByRole("button", { name: "Yes, confirm order", exact: true })
    .click();
  await expect(page.locator(".high-value-warning")).toBeVisible();
  expect(await getOrders(page)).toHaveLength(0);
  await page
    .getByRole("button", { name: "Yes, approve this amount", exact: true })
    .click();
  await expect(page.getByRole("dialog", { name: /Track order/ })).toBeVisible();
  expect(await getOrders(page)).toHaveLength(1);
});

test("sign up and sign in work with a persistent customer account", async ({
  page,
}) => {
  const email = `customer-${Date.now()}@example.com`;
  await page.goto("/");
  await page
    .locator(".desktop-nav")
    .getByRole("button", { name: "Sign in", exact: true })
    .click();
  let dialog = page.getByRole("dialog");
  await dialog.getByLabel("Your name").fill("Asha");
  await dialog.getByLabel("Email address").fill(email);
  await dialog
    .getByLabel("Password", { exact: true })
    .fill("correct-long-password");
  await dialog
    .getByRole("button", { name: "Create account", exact: true })
    .click();
  await expect(dialog).not.toBeVisible();
  await page
    .locator(".desktop-nav")
    .getByRole("button", { name: "Asha", exact: true })
    .click();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await page
    .locator(".desktop-nav")
    .getByRole("button", { name: "Sign in", exact: true })
    .click();
  dialog = page.getByRole("dialog");
  await dialog
    .getByRole("button", { name: "Already a member? Sign in", exact: true })
    .click();
  await dialog.getByLabel("Email address").fill(email);
  await dialog
    .getByLabel("Password", { exact: true })
    .fill("correct-long-password");
  await dialog.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(
    page
      .locator(".desktop-nav")
      .getByRole("button", { name: "Asha", exact: true }),
  ).toBeVisible();
});

test("mobile browsing and menu have no horizontal overflow", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.locator(".restaurant-card").first()).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBeTruthy();
  await page
    .getByLabel("Search dishes and restaurants", { exact: true })
    .fill("masala");
  await expect(
    page.getByRole("heading", { name: "Results for “masala”" }),
  ).toBeVisible();
  await expect(page.locator(".restaurant-card").first()).toBeVisible();
  await page
    .getByRole("button", { name: "Clear food search", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Restaurants in Bengaluru" }),
  ).toBeVisible();
  await page.screenshot({
    path: "../reports/customer-home-mobile.png",
    fullPage: true,
  });
  await page.locator(".restaurant-card .cover-link").first().click();
  await expect(page.getByLabel("Search this menu")).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBeTruthy();
  await page.screenshot({
    path: "../reports/customer-menu-mobile.png",
    fullPage: true,
  });
});

test("Genie shows the actual live cart and asks one question for a vague request", async ({
  page,
}) => {
  await page.goto("/");
  await addFirstDish(page);
  await page.locator(".genie-nav").click();
  const genie = page.getByRole("dialog", { name: "Chat with Genie" });
  await expect(genie.getByRole("region", { name: "Live cart" })).toBeVisible();
  await expect(genie.locator(".genie-live-cart")).toContainText("1 ×");
  await genie.getByRole("button", { name: "View cart", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Your cart" })).toBeVisible();
  await page.getByRole("button", { name: "Close cart", exact: true }).click();
  await page.locator(".genie-nav").click();
  await page
    .getByLabel("Message Genie")
    .fill("please get me something really tasty");
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(page.locator(".chat-message.assistant").last()).toContainText(
    "What are you craving",
  );
  await expect(
    page.locator(".chat-message.assistant").last().locator(".tool-traces"),
  ).toHaveCount(0);
});

test("Genie prepares, edits and confirms an order without using the selected provider", async ({ page }) => {
  await page.goto("/");
  await page.locator(".genie-nav").click();
  await page.getByLabel("AI provider").selectOption("groq");
  const message = page.getByLabel("Message Genie");
  const chat = page.getByRole("dialog", { name: "Chat with Genie" });
  const responses: string[] = [];
  page.on("response", async (response) => {
    if (response.url().endsWith("/api/chat")) responses.push(await response.text());
  });
  await message.fill("get vegetarian dinner under ₹1500");
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(chat.locator(".chat-preview")).toHaveCount(1);
  await expect(message).toBeEnabled();
  expect(await getOrders(page)).toHaveLength(0);
  await message.fill("make it two");
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(chat.locator(".chat-preview")).toHaveCount(2);
  await expect(chat.locator(".chat-preview").last()).toContainText("2 ×");
  await expect(message).toBeEnabled();
  expect(await getOrders(page)).toHaveLength(0);
  await message.fill("yes");
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(chat).toContainText("Order placed!");
  expect(await getOrders(page)).toHaveLength(1);
  await expect.poll(() => responses.length).toBe(3);
  for (const body of responses) {
    expect(body).toContain('"llm_requests": 0');
    expect(body).not.toContain("event: error");
  }
});
