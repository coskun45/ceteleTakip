import { test, expect, seed, loginStudent } from "./support/app.mjs";

// 1x1 transparent PNG
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64"
);

test.describe("homework with an image attachment", () => {
  test.use({ seedData: seed({
    homeworks: [{
      id: "h1", student_id: "stu-ali", title: "Resim ödevi",
      description: "Resme bak", file_path: "odevler_ogretmen/123_abc_resim.png", file_name: "resim.png",
      assigned_at: "2026-11-20", due_date: "2026-11-30"
    }]
  }) });

  test("'Görseli Aç' opens the image in a new tab", async ({ page, context }) => {
    await context.route(/fake\.storage/, route => route.fulfill({ contentType: "image/png", body: PNG }));
    await loginStudent(page);
    await page.locator("#studentNav [data-tab='odev']").click();
    await expect(page.locator("#ogrenciOdevler")).toContainText("Resim ödevi");

    // The 'Yapılacaklar' bucket opens by default on the student side.
    await expect(page.locator("#ogrenciOdevler").getByRole("button", { name: /Yapılacaklar/ }).first()).toHaveAttribute("aria-expanded", "true");
    await page.locator("#ogrenciOdevler").getByRole("button", { name: /Resim ödevi/ }).first().click();

    const link = page.getByRole("link", { name: /Görseli Aç/ });
    await expect(link).toBeVisible();
    const href = await link.getAttribute("href");
    console.log("HREF:", href);

    const [popup] = await Promise.all([context.waitForEvent("page"), link.click()]);
    await popup.waitForLoadState();
    console.log("POPUP URL:", popup.url());
    expect(popup.url()).toBe(href);
    const shown = await popup.evaluate(() => {
      const img = document.querySelector("img");
      return img ? img.naturalWidth : 0;
    });
    expect(shown).toBeGreaterThan(0);
  });
});
