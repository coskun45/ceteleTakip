import { test, expect, loginTeacher, openTeacherPage, ADMIN } from "./support/app.mjs";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = readFileSync(path.join(root, "icon-512.png"));

test("admin picks an image, crops/previews it, saves; tab icon, apple-touch-icon and logo change; reset works", async ({ page }) => {
  await loginTeacher(page, ADMIN);
  await openTeacherPage(page, "uygulamaayar");
  await expect(page.locator("#uygulamaAyarBolumu")).toBeVisible();
  await expect(page.locator("#currentAppIconInfo")).toHaveText("Varsayılan simge");

  await page.locator("#appIconFileInput").setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: SOURCE });
  await expect(page.locator("#appIconEditorBox")).toBeVisible();
  // ana ekran önizlemeleri (Android, iPhone, tablet) ve sekme önizlemesi oluştu
  await expect(page.locator("[data-icon-preview] img")).toHaveCount(3);
  await expect(page.locator("#appIconTabPreview")).toHaveAttribute("src", /^data:image\/png/);
  await page.locator("#appIconZoom").fill("1.5");
  await page.locator("#appIconPadding").fill("10");

  await page.getByRole("button", { name: "💾 Kaydet" }).click();
  await expect(page.locator("#iconChangeMsg")).toContainText("Yeni simge kaydedildi");

  const sizes = await page.evaluate(async () => {
    const st = window.__fakeDb.state.storage;
    return Object.keys(st).filter(k => k.startsWith("icons/")).map(k => k.split("/").pop()).sort();
  });
  expect(sizes).toEqual(["icon-180.png", "icon-192.png", "icon-32.png", "icon-512.png", "icon-maskable-512.png"]);
  await expect(page.locator("#dynamicFavicon")).toHaveAttribute("href", /icons\/.+\/icon-32\.png\?v=1$/);
  await expect(page.locator("#dynamicAppleIcon")).toHaveAttribute("href", /icons\/.+\/icon-180\.png\?v=1$/);
  await expect(page.locator("#headerAppIconBadge img")).toHaveAttribute("src", /icon-192\.png\?v=1$/);

  page.once("dialog", d => d.accept());
  await page.getByRole("button", { name: "↩️ Varsayılan Simgeye Dön" }).click();
  await expect(page.locator("#dynamicAppleIcon")).toHaveAttribute("href", "apple-touch-icon.png");
  await expect(page.locator("#currentAppIconInfo")).toHaveText("Varsayılan simge");
  expect(page.appErrors).toEqual([]);
});

test("generated icons have the right pixel sizes (canvas output)", async ({ page }) => {
  await loginTeacher(page, ADMIN);
  await openTeacherPage(page, "uygulamaayar");
  await page.locator("#appIconFileInput").setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: SOURCE });
  await expect(page.locator("#appIconEditorBox")).toBeVisible();
  const dims = await page.evaluate(async () => {
    const pngs = await renderAppIconPngs();
    const out = {};
    for (const [k, b] of Object.entries(pngs)) {
      const bmp = await createImageBitmap(b);
      out[k] = `${bmp.width}x${bmp.height}:${b.type}`;
    }
    return out;
  });
  expect(dims).toEqual({ "512": "512x512:image/png", "192": "192x192:image/png", "180": "180x180:image/png", "32": "32x32:image/png", maskable512: "512x512:image/png" });
});
