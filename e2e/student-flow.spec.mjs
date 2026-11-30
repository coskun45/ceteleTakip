import { test, expect, loginStudent, seed } from "./support/app.mjs";

const card = (page, id) => page.locator(".tracker-card", { has: page.locator(`#${id}`) });

test("student saves the weekly tracker and sees points", async ({ page }) => {
  await loginStudent(page);
  const kuranPlus5 = card(page, "act_kuran").getByRole("button", { name: "Kur'an Okuma: 5 ekle" });
  await kuranPlus5.click();
  await kuranPlus5.click();
  await expect(page.locator("#act_kuran")).toHaveValue("10");
  await card(page, "act_namaz").getByRole("button", { name: "Namaz: 5 ekle" }).click();
  await expect(page.locator("#act_namaz")).toHaveValue("5");
  await expect(page.locator("#trackerDirtyIndicator")).toHaveText("● Kaydedilmemiş değişiklik var");
  await page.getByRole("button", { name: "Haftalık Çetelemi Kaydet ✅" }).click();
  await expect(page.locator("#trackerSuccessPopup")).toBeVisible();
  // kuran 10×2 + namaz 5×1
  await expect(page.locator("#ogrenciBuyukPuan")).toHaveText("25");
  await expect(page.locator("#ogrenciPuanKirilimi")).toHaveText("Çetele: 25 · Ödev: +0 · Not: +0");
  await expect(page.locator("#trackerDirtyIndicator")).toHaveText("Tüm değişiklikler kayıtlı");
  // optional jump to progress from the popup
  await page.getByRole("button", { name: "📊 Gelişimimi Gör" }).click();
  await expect(page.locator("#trackerSuccessPopup")).toBeHidden();
  await expect(page.locator("#ogrGelisimKart")).toBeVisible();
  expect(page.appErrors).toEqual([]);
});

test("typing into an activity whose name has an apostrophe does not throw", async ({ page }) => {
  await loginStudent(page);
  await page.locator("#act_kuran").fill("10");
  await expect(card(page, "act_kuran")).toBeVisible();
  expect(page.appErrors).toEqual([]);
});

test.describe("with homework", () => {
  test.use({ seedData: seed({
    homeworks: [{ id: "h1", student_id: "stu-ali", title: "Yazı ödevi", description: "Bir paragraf yaz", assigned_at: "2026-11-20", due_date: "2026-11-30" }]
  }) });

  test("student submits homework and it moves to 'awaiting approval'", async ({ page }) => {
    await loginStudent(page);
    await page.locator("#studentNav [data-tab='odev']").click();
    await expect(page.locator("#ogrOdevlerKart")).toBeVisible();
    await expect(page.locator("#ogrenciOdevler")).toContainText("Yazı ödevi");
    await page.locator("#gonderilecekOdev").selectOption("h1");
    await page.locator("#odevYazi").fill("Paragrafım hazır");
    await page.getByRole("button", { name: "Ödevimi Gönder 🚀" }).click();
    await expect(page.locator("#gonderiMesaj")).toHaveText("✅ Ödevin ve tüm materyallerin başarıyla gönderildi!");
    await expect(page.locator("#gonderilecekOdev option[value='h1']")).toHaveText("#1 Yazı ödevi [ONAY BEKLİYOR]");
    expect(page.appErrors).toEqual([]);
  });
});
