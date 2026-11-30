import { test, expect } from "./support/app.mjs";

test("page loads the login screen without errors", async ({ page }) => {
  await page.goto("/index.html");
  await expect(page).toHaveTitle(/Gelişim Takip/);
  await expect(page.locator("#login")).toBeVisible();
  await expect(page.locator("#app")).toBeHidden();
  await expect(page.locator("#ogrenciPaneli")).toBeHidden();
  await expect(page.locator("#headerLogoutBtn")).toBeHidden();
  expect(page.appErrors).toEqual([]);
});

test("static assets are served", async ({ request }) => {
  for (const asset of ["/manifest.json", "/styles.css", "/service-worker.js"]) {
    const res = await request.get(asset);
    expect(res.status(), asset).toBe(200);
  }
  const manifest = await (await request.get("/manifest.json")).json();
  expect(manifest.name || manifest.short_name).toBeTruthy();
});
