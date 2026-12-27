import { test, expect, type Page } from "@playwright/test";
const API = process.env.PLAYWRIGHT_API_URL || "http://localhost:8000";
async function ownedOrders(page: Page) {
  const token = await page.evaluate(() => localStorage.getItem("twiggy_token"));
  if (!token) return [];
  const response = await page.request.get(API + "/api/orders", {
    headers: { Authorization: `Bearer ${token}` },
  });
  return (await response.json()).orders;
}

test("dictation stays an editable draft, Hinglish previews safely and replies can be spoken", async ({
  page,
}) => {
  await page.addInitScript(() => {
    class Recognition {
      onresult: ((event: unknown) => void) | null = null;
      onend: (() => void) | null = null;
      onerror: ((event: unknown) => void) | null = null;
      start() {
        setTimeout(() => {
          this.onresult?.({
            resultIndex: 0,
            results: [
              {
                isFinal: true,
                0: { transcript: "bhai mujhe veg khana 300 ke andar chahiye" },
              },
            ],
          });
          this.onend?.();
        }, 30);
      }
      stop() {
        this.onend?.();
      }
      abort() {}
    }
    const spoken: string[] = [];
    Object.defineProperty(window, "SpeechRecognition", {
      value: Recognition,
      configurable: true,
    });
    Object.defineProperty(window, "SpeechSynthesisUtterance", {
      value: class {
        text: string;
        onend: (() => void) | null = null;
        constructor(text: string) {
          this.text = text;
        }
      },
      configurable: true,
    });
    Object.defineProperty(window, "speechSynthesis", {
      value: {
        getVoices: () => [],
        cancel: () => {},
        speak: (utterance: { text: string; onend?: () => void }) => {
          spoken.push(utterance.text);
          setTimeout(() => utterance.onend?.(), 20);
        },
      },
      configurable: true,
    });
    (window as unknown as { spoken: string[] }).spoken = spoken;
  });
  let chatCalls = 0;
  const bodies: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/api/chat")) chatCalls++;
  });
  page.on("response", async (response) => {
    if (response.url().endsWith("/api/chat"))
      bodies.push(await response.text());
  });
  await page.goto("/");
  await page.locator(".genie-nav").click();
  await page.getByLabel("Chat language").selectOption("hinglish");
  await page
    .getByRole("button", { name: "Start dictation", exact: true })
    .click();
  await expect(page.getByLabel("Message Genie")).toHaveValue(
    "bhai mujhe veg khana 300 ke andar chahiye",
  );
  expect(chatCalls).toBe(0);
  expect(await ownedOrders(page)).toHaveLength(0);
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(page.locator(".chat-preview")).toHaveCount(1);
  await expect(
    page.getByRole("dialog", { name: "Chat with Genie" }),
  ).toContainText("Aapka cart ready hai");
  expect(await ownedOrders(page)).toHaveLength(0);
  await page
    .getByRole("button", { name: "Read reply aloud", exact: true })
    .click();
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as { spoken: string[] }).spoken.length,
      ),
    )
    .toBe(1);
  await expect.poll(() => bodies.length).toBe(1);
  expect(bodies[0]).toContain('"llm_requests": 0');
  await page.screenshot({
    path: "../reports/bonus-voice-hinglish.png",
    fullPage: true,
  });
});

test("denied microphone permission leaves text ordering available", async ({
  page,
}) => {
  await page.addInitScript(() => {
    class Recognition {
      onerror: ((event: { error: string }) => void) | null = null;
      onend: (() => void) | null = null;
      start() {
        setTimeout(() => {
          this.onerror?.({ error: "not-allowed" });
          this.onend?.();
        }, 20);
      }
      stop() {}
      abort() {}
    }
    Object.defineProperty(window, "SpeechRecognition", {
      value: Recognition,
      configurable: true,
    });
  });
  await page.goto("/");
  await page.locator(".genie-nav").click();
  await page
    .getByRole("button", { name: "Start dictation", exact: true })
    .click();
  await expect(page.locator(".voice-note")).toContainText(
    "Microphone access was denied",
  );
  await page.getByLabel("Message Genie").fill("something nice");
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(
    page.getByRole("dialog", { name: "Chat with Genie" }),
  ).toContainText("What are you craving");
});

test("weather is opt-in and unavailable weather retains time-of-day suggestions", async ({
  page,
}) => {
  const baseline = await page.request.get(
    API + "/api/suggestions?city=Bengaluru&weather=false",
  );
  const fixture = await baseline.json();
  let calls = 0;
  await page.route("**/api/suggestions?**", async (route) => {
    if (route.request().method() === "OPTIONS") return route.continue();
    const url = new URL(route.request().url());
    expect(url.searchParams.has("address")).toBe(false);
    const weather = url.searchParams.get("weather") === "true";
    if (weather) calls++;
    const data = { ...fixture };
    data.weather_status = weather ? "unavailable" : "off";
    data.weather = null;
    await route.fulfill({ json: data });
  });
  await page.goto("/");
  const section = page.getByRole("region", {
    name: "Suggestions for right now",
  });
  await expect(section).toBeVisible();
  expect(calls).toBe(0);
  await section
    .getByRole("button", { name: "Use city weather", exact: true })
    .click();
  await expect(section).toContainText("Weather is unavailable right now");
  await expect(section.locator(".context-card")).toHaveCount(4);
  await expect(section).toContainText("India time");
  expect(calls).toBe(1);
});

test("friends join a shared link, contribute privately and only the host checks out", async ({
  browser,
}) => {
  const hostContext = await browser.newContext();
  const friendContext = await browser.newContext();
  const host = await hostContext.newPage(),
    friend = await friendContext.newPage();
  try {
    await host.goto(process.env.PLAYWRIGHT_BASE_URL || "http://localhost:3000");
    await host.locator(".restaurant-card .cover-link").first().click();
    await host
      .getByRole("button", {
        name: "Order with friends · Start a shared cart",
        exact: true,
      })
      .click();
    const hostGroup = host.getByRole("dialog", {
      name: "Group order",
      exact: true,
    });
    await hostGroup.getByLabel("Group name").fill("Friday lunch together");
    await hostGroup.getByLabel("Your name for the group").fill("Abhiram");
    await hostGroup
      .getByRole("button", { name: "Create shared cart", exact: true })
      .click();
    const link = hostGroup.getByLabel("Group invitation link");
    await expect(link).toBeVisible();
    await friend.goto(await link.inputValue());
    const friendGroup = friend.getByRole("dialog", {
      name: "Group order",
      exact: true,
    });
    await friendGroup.getByLabel("Your name for the group").fill("Riya");
    await friendGroup
      .getByRole("button", { name: "Join shared cart", exact: true })
      .click();
    await expect(friendGroup.locator(".shared-members")).toContainText(
      "Abhiram",
    );
    await friendGroup
      .getByRole("button", { name: /^Add .* to shared cart$/ })
      .first()
      .click();
    await expect(friendGroup.locator(".shared-line")).toHaveCount(1);
    await expect(hostGroup.locator(".shared-line")).toHaveCount(1, {
      timeout: 10000,
    });
    expect(await ownedOrders(host)).toHaveLength(0);
    expect(await ownedOrders(friend)).toHaveLength(0);
    await expect(
      friendGroup.getByRole("button", { name: "Lock cart for review" }),
    ).toHaveCount(0);
    await host.screenshot({
      path: "../reports/bonus-shared-cart.png",
      fullPage: true,
    });
    await hostGroup
      .getByRole("button", { name: "Lock cart for review", exact: true })
      .click();
    await expect(hostGroup).toContainText("Changes are paused");
    await hostGroup
      .getByRole("button", { name: "Continue to checkout", exact: true })
      .click();
    const address = host.getByRole("dialog", { name: "Delivery address" });
    await expect(address).toBeVisible();
    {
      await address
        .getByLabel("Complete address")
        .fill("Flat 8, MG Road, near Central Metro, Bengaluru");
      await address
        .getByRole("button", { name: "Save delivery address", exact: true })
        .click();
    }
    await expect(
      host.getByRole("heading", { name: "Let’s make it a meal." }),
    ).toBeVisible();
    expect(await ownedOrders(host)).toHaveLength(0);
    await host
      .getByRole("button", { name: "Yes, confirm order", exact: true })
      .click();
    await expect(
      host.getByRole("dialog", { name: /Track order/ }),
    ).toBeVisible();
    await expect(friendGroup).toContainText("The host confirmed this order", {
      timeout: 10000,
    });
    expect(await ownedOrders(host)).toHaveLength(1);
    expect(await ownedOrders(friend)).toHaveLength(0);
  } finally {
    await hostContext.close();
    await friendContext.close();
  }
});

test("mobile suggestions and shared carts stay within the viewport", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(
    page.getByRole("region", { name: "Suggestions for right now" }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page
    .getByRole("button", { name: /Order with friends\s*Share a link/ })
    .click();
  await expect(
    page.getByRole("dialog", { name: "Group order", exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});

test("host must explicitly replace a personal cart before freezing a group", async ({
  page,
}) => {
  await page.goto("/");
  await page.locator(".restaurant-card .cover-link").first().click();
  await page
    .locator(".dish-card")
    .first()
    .getByRole("button", { name: "Add", exact: true })
    .click();
  await page
    .getByRole("button", {
      name: "Order with friends · Start a shared cart",
      exact: true,
    })
    .click();
  const group = page.getByRole("dialog", { name: "Group order", exact: true });
  await group.getByLabel("Your name for the group").fill("Host");
  await group
    .getByRole("button", { name: "Create shared cart", exact: true })
    .click();
  await group
    .getByRole("button", { name: /^Add .* to shared cart$/ })
    .first()
    .click();
  await group
    .getByRole("button", { name: "Lock cart for review", exact: true })
    .click();
  await expect(group.getByRole("alert")).toContainText(
    "Your personal cart has items",
  );
  expect(await ownedOrders(page)).toHaveLength(0);
  await group
    .getByRole("button", { name: "Yes, replace my personal cart", exact: true })
    .click();
  await expect(group).toContainText("Changes are paused");
  expect(await ownedOrders(page)).toHaveLength(0);
});
