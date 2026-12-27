import { test, expect } from "@playwright/test";
const API = process.env.PLAYWRIGHT_API_URL || "http://localhost:8000";

test("tracking reconnects after a hosting stream closes and stops at delivery", async ({
  page,
}) => {
  const auth = await page.request.post(API + "/api/eval/token", {
    data: { diet: "veg", allergens: [], city: "Bengaluru", budget: 100000 },
  });
  expect(auth.ok()).toBe(true);
  const { token } = await auth.json();
  const headers = { Authorization: `Bearer ${token}` };
  const restaurants = await page.request.get(API + "/api/restaurants", {
    headers,
  });
  const restaurant = (await restaurants.json()).restaurants[0];
  const menu = await page.request.get(
    API + `/api/restaurants/${restaurant.id}/menu`,
    { headers },
  );
  const dish = (await menu.json()).dishes.find(
    (d: { eligible: boolean }) => d.eligible,
  );
  expect(
    (
      await page.request.post(API + "/api/cart/items", {
        headers,
        data: { dish_id: dish.id },
      })
    ).ok(),
  ).toBe(true);
  const preview = await page.request.post(API + "/api/orders/preview", {
    headers,
  });
  const placed = await page.request.post(API + "/api/orders", {
    headers,
    data: { confirmation_id: (await preview.json()).confirmation_id },
  });
  expect(placed.ok()).toBe(true);
  const order = await placed.json();
  let streams = 0;
  await page.addInitScript(
    (value) => localStorage.setItem("twiggy_token", value),
    token,
  );
  await page.route(/\/api\/orders\/[^/]+\/events$/, async (route) => {
    if (route.request().method() === "OPTIONS") return route.continue();
    // Simulate a normal hosting time limit, then replay the latest persisted-state shape.
    const status = ++streams === 1 ? "PLACED" : "DELIVERED";
    await route.fulfill({
      contentType: "text/event-stream",
      body: `event: order_status\ndata: ${JSON.stringify({ ...order, status })}\n\n`,
    });
  });
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Orders", exact: true }).click();
    await expect(page.locator(".order-status")).toHaveText(/delivered/i, {
      timeout: 10000,
    });
    expect(streams).toBe(2);
    expect(
      (await page.request.get(API + "/api/orders", { headers })).ok(),
    ).toBe(true);
  } finally {
    await page.request.post(API + `/api/orders/${order.order_id}/cancel`, {
      headers,
    });
  }
});
