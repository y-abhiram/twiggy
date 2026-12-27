import { test, expect } from "@playwright/test";

test("hero and cuisine photos load from the deployed serving mode", async ({
  page,
}) => {
  await page.goto("/");
  const photos = page.locator(".hero img, .cuisine-tile img");
  await expect(photos.first()).toBeVisible();
  expect(await photos.count()).toBeGreaterThan(1);
  await expect
    .poll(async () =>
      photos.evaluateAll((nodes) =>
        nodes.every(
          (node) =>
            (node as HTMLImageElement).complete &&
            (node as HTMLImageElement).naturalWidth > 16,
        ),
      ),
    )
    .toBe(true);
  const mode = await page
    .locator('meta[name="twiggy-image-mode"]')
    .getAttribute("content");
  if (mode === "direct") {
    await expect
      .poll(() =>
        photos.evaluateAll((nodes) =>
          nodes.every((node) => {
            const source = new URL(
              (node as HTMLImageElement).getAttribute("src") || "",
              location.href,
            );
            return (
              source.origin === location.origin &&
              source.pathname.startsWith("/food/")
            );
          }),
        ),
      )
      .toBe(true);
  }
});
