import { test, expect } from "@playwright/test";

test("live words are visible before becoming an editable voice draft", async ({
  page,
}) => {
  await page.addInitScript(() => {
    class Recognition {
      interimResults = false;
      onresult: ((event: unknown) => void) | null = null;
      onend: (() => void) | null = null;
      start() {
        setTimeout(
          () =>
            this.onresult?.({
              resultIndex: 0,
              results: [
                { isFinal: false, 0: { transcript: "two dosas please" } },
              ],
            }),
          25,
        );
      }
      stop() {
        this.onend?.();
      }
      abort() {}
    }
    Object.defineProperty(window, "SpeechRecognition", {
      value: Recognition,
      configurable: true,
    });
  });
  let chatRequests = 0;
  page.on("request", (request) => {
    if (request.url().endsWith("/api/chat")) chatRequests++;
  });
  await page.goto("/");
  await page.locator(".genie-nav").click();
  await page
    .getByRole("button", { name: "Start dictation", exact: true })
    .click();
  await expect(page.locator(".voice-note")).toHaveText(
    "Hearing: two dosas please",
  );
  await expect(page.getByLabel("Message Genie")).toHaveValue("");
  await page
    .getByRole("button", { name: "Stop dictation", exact: true })
    .click();
  await expect(page.getByLabel("Message Genie")).toHaveValue(
    "two dosas please",
  );
  expect(chatRequests).toBe(0);
});

for (const [code, message] of [
  ["network", "speech service could not connect"],
  ["audio-capture", "No microphone is available"],
  ["no-speech", "No speech was detected"],
]) {
  test(`voice ${code} errors stay visible and typing remains available`, async ({
    page,
  }) => {
    await page.addInitScript((error) => {
      class Recognition {
        onerror: ((event: { error: string }) => void) | null = null;
        onend: (() => void) | null = null;
        start() {
          setTimeout(() => {
            this.onerror?.({ error });
            this.onend?.();
          }, 25);
        }
        stop() {}
        abort() {}
      }
      Object.defineProperty(window, "SpeechRecognition", {
        value: Recognition,
        configurable: true,
      });
    }, code);
    await page.goto("/");
    await page.locator(".genie-nav").click();
    await page
      .getByRole("button", { name: "Start dictation", exact: true })
      .click();
    await expect(page.locator(".voice-note")).toContainText(message);
    await expect(
      page.getByRole("button", { name: "Start dictation", exact: true }),
    ).toBeEnabled();
    await page.getByLabel("Message Genie").fill("two dosas please");
    await expect(
      page.getByRole("button", { name: "Send message", exact: true }),
    ).toBeEnabled();
  });
}
