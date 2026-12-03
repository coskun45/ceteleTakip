// Haftalık ödev takibi uçtan uca: öğretmen oluşturur → öğrenci görür ve gönderir → öğretmen onaylar.
import { test, expect, loginTeacher, switchTo, openTeacherPage, openStudentPage } from "./support/app.mjs";

test("teacher creates a weekly homework, student submits, teacher approves", async ({ page }) => {
  await loginTeacher(page);
  await openTeacherPage(page, "haftalikodev");
  const card = page.locator("#haftalikOdevBolumu");
  await expect(card).toBeVisible();
  await expect(page.locator("#weeklyHwWeeks")).toContainText("Henüz haftalık ödev yok");

  await page.locator("#weeklyHwTitle").fill("Yasin Suresi Ezberi");
  await page.locator("#weeklyHwDetail").fill("İlk 10 ayet");
  await expect(page.locator("#weeklyHwWeekLabel")).toHaveText("Hafta: 23.11.2026 – 29.11.2026");
  await expect(page.locator('#weeklyHwClassList input[value="cls-5a"]')).toBeChecked();
  await page.locator("#weeklyHwSaveBtn").click();
  await expect(page.locator("#weeklyHwMsg")).toContainText("✅");

  const week = page.locator('#weeklyHwWeeks > .weekly-week[data-week="2026-11-23"]');
  await expect(week.locator(".weekly-week-meta")).toHaveText("1 ödev · 2 öğrenci");
  await expect(week.locator(".weekly-week-body")).toBeVisible();
  const item = week.locator(".weekly-hw-item").first();
  await item.locator(".weekly-hw-item-btn").click();
  await expect(item.locator(".weekly-hw-row")).toHaveCount(2);
  await expect(item.locator('.weekly-hw-row[data-status="missing"]')).toHaveCount(2);

  // Öğrenci: haftalar kapalı başlar, kendi ödevini görür ve mevcut formla gönderir.
  await switchTo(page, "student");
  await openStudentPage(page, "haftalikodev");
  const sweek = page.locator('#ogrenciHaftalikOdevler > .weekly-week[data-week="2026-11-23"]');
  await expect(sweek).toBeVisible();
  await expect(sweek.locator(".weekly-week-body")).toBeHidden();
  await sweek.locator(".weekly-week-btn").click();
  const sitem = sweek.locator(".weekly-hw-item").first();
  await expect(sitem).toContainText("Yapılmadı");
  await sitem.locator(".weekly-hw-item-btn").click();
  await sitem.locator(".weekly-hw-submit-btn").click();
  await expect(page.locator("#ogrOdevGonderKart")).toBeVisible();
  await expect(page.locator("#gonderilecekOdev option:checked")).toContainText("Yasin Suresi Ezberi");
  await page.locator("#odevYazi").fill("Ezberledim hocam");
  await page.locator("#odevGonderBtn").click();
  await expect(page.locator("#gonderiMesaj")).toContainText("✅");
  await openStudentPage(page, "haftalikodev");
  await sweek.locator(".weekly-week-btn").click();
  await expect(sweek.locator(".weekly-hw-item").first()).toContainText("Onay bekliyor");
  await expect(page.locator("#ogrenciHaftalikOdevler")).not.toContainText("Ayşe");

  // Öğretmen: durum "Onay bekliyor"; onaylayınca "Onaylandı".
  await switchTo(page, "teacher");
  await openTeacherPage(page, "haftalikodev");
  await week.locator(".weekly-week-btn").click();
  await item.locator(".weekly-hw-item-btn").click();
  const aliRow = item.locator('.weekly-hw-row[data-student-id="stu-ali"]');
  await expect(aliRow).toHaveAttribute("data-status", "pending");
  await expect(item.locator(".weekly-hw-summary")).toContainText("Yapmayan: 1");

  await openTeacherPage(page, "odevler");
  await page.evaluate(async () => {
    const sub = window.__fakeDb.rows("homework_submissions").find(s => s.student_id === "stu-ali");
    await window.approveSubmissionWithEvaluation(sub.id, "x", "y", sub.homework_id, "stu-ali");
  });
  await openTeacherPage(page, "haftalikodev");
  await week.locator(".weekly-week-btn").click();
  await item.locator(".weekly-hw-item-btn").click();
  await expect(aliRow).toHaveAttribute("data-status", "approved");
  await expect(item.locator(".weekly-hw-summary")).toContainText("Yapan (onaylı): 1");
  expect(page.appErrors).toEqual([]);
});
