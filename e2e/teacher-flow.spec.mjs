import { test, expect, loginTeacher, openTeacherPage, ADMIN } from "./support/app.mjs";

test("teacher navigates every page through the menu", async ({ page }) => {
  await loginTeacher(page);
  const pages = {
    siniflarim: "#sinifYonetimiBolumu", ogrenciler: "#ogrenciListesiBolumu", ogrenciekle: "#ogrenciEkleBolumu",
    odevgonder: "#odevGonderBolumu", odevler: "#odevlerBolumu", derskatilim: "#dersKatilimBolumu",
    hedefler: "#ozelHedefBolumu", ezber: "#ezberBolumu", notlar: "#gelisimNotuBolumu",
    dersnotlari: "#dersNotlariBolumu", raporlar: "#raporlarBolumu"
  };
  for (const [key, section] of Object.entries(pages)) {
    await openTeacherPage(page, key);
    await expect(page.locator(section), key).toBeVisible();
    await expect(page.locator("#teacherSummaryBox")).toBeHidden();
  }
  expect(page.appErrors).toEqual([]);
});

test("teacher adds a student and sees them in the list", async ({ page }) => {
  await loginTeacher(page);
  await openTeacherPage(page, "ogrenciekle");
  await page.locator("#studentName").fill("Mehmet Can");
  await page.locator("#studentEmail").fill("mehmet@test.local");
  await page.locator("#studentPassword").fill("mehmet123");
  await page.getByRole("button", { name: "Öğrenciyi Kaydet" }).click();
  await expect(page.locator("#addMessage")).toHaveText("✅ Öğrenci başarıyla eklendi!");
  await openTeacherPage(page, "ogrenciler");
  await expect(page.locator(".student-mini-card", { hasText: "Mehmet Can" })).toBeVisible();
  expect(page.appErrors).toEqual([]);
});

test("admin creates a class and adds a student to it (student stays in 5-A)", async ({ page }) => {
  await loginTeacher(page, ADMIN);
  await openTeacherPage(page, "siniflarim");
  await page.locator("#newClassName").fill("Hafızlık 1");
  await page.getByRole("button", { name: "➕ Yeni Sınıf Oluştur" }).click();
  await expect(page.locator("#classManageMsg")).toContainText('"Hafızlık 1" sınıfı oluşturuldu');
  const card = page.locator("#teacherClassesList .activity-item-card").filter({ has: page.locator("strong", { hasText: "Hafızlık 1" }) });
  await card.locator("select").selectOption({ label: "Ali Yılmaz (ayrıca: 5-A)" });
  await card.getByRole("button", { name: "+ Ekle" }).click();
  await expect(card).toContainText("1 Öğrenci");
  await expect(page.locator("#activeClassSummary")).toContainText('Aktif: "Hafızlık 1" (1 öğrenci)');
  expect(page.appErrors).toEqual([]);
});

test("teacher sends homework to all students", async ({ page }) => {
  const dialogs = [];
  page.on("dialog", d => { dialogs.push(d.message()); d.accept(); });
  await loginTeacher(page);
  await openTeacherPage(page, "odevgonder");
  await page.locator("#homeworkTargetType").selectOption("all");
  await page.locator("#homeworkTitle").fill("Fatiha ezberi");
  await page.locator("#homeworkDetail").fill("Fatiha suresini ezberle");
  await page.getByRole("button", { name: "Ödevi Kaydet" }).click();
  await expect.poll(() => dialogs).toContain("✅ Ödev 2 öğrenciye gönderildi!");
  await openTeacherPage(page, "odevler");
  await expect(page.locator("#teacherMenuHomeworkTodoSection")).toContainText("Fatiha ezberi");
  expect(page.appErrors).toEqual([]);
});
