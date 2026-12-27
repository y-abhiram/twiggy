import { test, expect } from "@playwright/test";

test("automatic backup is visible without changing the preferred provider", async ({
  page,
}) => {
  await page.route("**/api/chat", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    expect(route.request().postDataJSON().provider).toBe("openai");
    const events = [
      [
        "conversation",
        { conversation_id: "fallback-ui-test", provider: "openai" },
      ],
      [
        "provider_fallback",
        {
          from_provider: "openai",
          to_provider: "gemini",
          message: "OpenAI reached its request limit. Trying Gemini.",
        },
      ],
      [
        "provider_selected",
        {
          provider: "gemini",
          message: "OpenAI is unavailable; using Gemini for this request.",
        },
      ],
      ["text", { delta: "What cuisine would you like for this meal?" }],
      [
        "done",
        {
          provider: "gemini",
          requested_provider: "openai",
          fallback_used: true,
          llm_requests: 2,
        },
      ],
    ];
    await route.fulfill({
      contentType: "text/event-stream",
      body: events
        .map(
          ([name, data]) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`,
        )
        .join(""),
    });
  });
  await page.goto("/");
  await page.locator(".genie-nav").click();
  await page.getByLabel("AI provider").selectOption("openai");
  await page
    .getByLabel("Message Genie")
    .fill("A supper evoking childhood memories");
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(page.locator(".provider-notice")).toHaveText(
    "OpenAI is unavailable; using Gemini for this request.",
  );
  await expect(page.getByLabel("AI provider")).toHaveValue("openai");
  await expect(
    page.getByRole("dialog", { name: "Chat with Genie" }),
  ).toContainText("What cuisine would you like");
  await expect(page.locator(".chat-preview")).toHaveCount(0);
});
