// Full user journeys across both roles in one browser page: what the teacher does must arrive at the
// student, and what the student does must arrive at the teacher. (Logout does not reload the page,
// so the in-memory fake backend keeps everything that was saved.)
import { test, expect, seed, loginTeacher, loginStudent, openTeacherPage, openStudentPage, switchTo } from "./support/app.mjs";

/** Open a homework bucket (collapsed by default) and the submission card inside it. */
async function openSubmission(page, sectionId, title) {
  const section = page.locator(`#${sectionId}`);
  // Cards can be nested (e.g. grouped per student); the innermost one holds the evaluation form.
  const card = section.locator(".sub-accordion-card", { hasText: title }).last();
  if (!(await card.isVisible())) await section.locator(".hw-bucket-header-btn").click();
  // open every collapsed accordion level on the way down
  const levels = section.locator(".sub-accordion-card", { hasText: title });
  for (let i = 0; i < (await levels.count()); i++) {
    const level = levels.nth(i);
    const body = level.locator(":scope > .sub-accordion-body");
    if (!(await body.isVisible())) await level.locator(":scope > .sub-accordion-btn").click();
  }
  await expect(card.locator("textarea")).toBeVisible();
  return card;
}

test.describe("homework round trip", () => {
  test.use({ seedData: seed({
    homeworks: [
      { id: "h1", student_id: "stu-ali", title: "Fatiha ezberi", description: "Ezberle ve oku", assigned_at: "2026-11-20T08:00:00Z", due_date: "2026-11-30" },
      { id: "h2", student_id: "stu-ali", title: "İhlas ezberi", description: "Ezberle", assigned_at: "2026-11-21T08:00:00Z", due_date: "2026-11-30" }
    ]
  }) });

  test("student submits → teacher approves with points → student sees the result", async ({ page }) => {
    test.setTimeout(60_000);
    // 1) student submits
    await loginStudent(page);
    await openStudentPage(page, "odev");
    await page.locator("#gonderilecekOdev").selectOption("h1");
    await page.locator("#odevYazi").fill("Hocam Fatiha'yı ezberledim");
    await page.getByRole("button", { name: "Ödevimi Gönder 🚀" }).click();
    await expect(page.locator("#gonderiMesaj")).toHaveText("✅ Ödevin ve tüm materyallerin başarıyla gönderildi!");

    // 2) teacher reviews
    await switchTo(page, "teacher");
    await openTeacherPage(page, "odevler");
    const pending = page.locator("#teacherMenuHomeworkPendingSection");
    await expect(pending).toContainText("Fatiha ezberi");
    const card = await openSubmission(page, "teacherMenuHomeworkPendingSection", "Fatiha ezberi");
    await expect(card).toContainText("Hocam Fatiha'yı ezberledim");
    await card.locator("input[type=number]").fill("15");
    await card.locator("textarea").fill("Çok güzel, tecvide dikkat");
    await card.getByRole("button", { name: "✅ Kabul Et / Onayla" }).click();
    await expect(page.locator("#teacherMenuHomeworkDoneSection")).toContainText("Fatiha ezberi");
    await expect(pending).not.toContainText("Fatiha ezberi");

    // 3) student sees approval, note and points
    await switchTo(page, "student");
    await openStudentPage(page, "odev");
    await expect(page.locator("#gonderilecekOdev option[value='h1']")).toContainText("Fatiha ezberi");
    await expect(page.locator("#ogrenciOdevler")).toContainText("Çok güzel, tecvide dikkat");
    await expect(page.locator("#ogrenciPuanKirilimi")).toContainText("Ödev: +15");
    expect(page.appErrors).toEqual([]);
  });

  test("teacher returns a submission → student fixes and resubmits → teacher sees it pending again", async ({ page }) => {
    test.setTimeout(60_000);
    await loginStudent(page);
    await openStudentPage(page, "odev");
    await page.locator("#gonderilecekOdev").selectOption("h2");
    await page.locator("#odevYazi").fill("İlk deneme");
    await page.getByRole("button", { name: "Ödevimi Gönder 🚀" }).click();
    await expect(page.locator("#gonderiMesaj")).toContainText("başarıyla gönderildi");

    await switchTo(page, "teacher");
    await openTeacherPage(page, "odevler");
    const card = await openSubmission(page, "teacherMenuHomeworkPendingSection", "İhlas ezberi");
    await card.locator("textarea").fill("Son ayeti tekrar oku");
    await card.getByRole("button", { name: "↩️ Öğrenciye Geri Gönder" }).click();
    await expect(page.locator("#teacherMenuHomeworkReviseSection")).toContainText("İhlas ezberi");

    await switchTo(page, "student");
    await openStudentPage(page, "odev");
    await expect(page.locator("#ogrenciOdevler")).toContainText("Son ayeti tekrar oku");
    await page.locator("#gonderilecekOdev").selectOption("h2");
    await page.locator("#odevYazi").fill("Düzelttim");
    await page.getByRole("button", { name: "Ödevimi Gönder 🚀" }).click();
    await expect(page.locator("#gonderiMesaj")).toContainText("başarıyla gönderildi");

    await switchTo(page, "teacher");
    await openTeacherPage(page, "odevler");
    await expect(page.locator("#teacherMenuHomeworkPendingSection")).toContainText("İhlas ezberi");
    await expect(page.locator("#teacherMenuHomeworkReviseSection")).not.toContainText("İhlas ezberi");
    expect(page.appErrors).toEqual([]);
  });
});

test("teacher writes a development note → student sees it with points", async ({ page }) => {
  await loginTeacher(page);
  await openTeacherPage(page, "notlar");
  await page.locator("#noteStudent").selectOption("stu-ali");
  await page.locator("#noteTitle").fill("Tecvid gelişimi");
  await page.locator("#noteContent").fill("Medleri çok iyi uyguluyor");
  await page.locator("#notePoints").fill("3");
  await page.getByRole("button", { name: "Notu ve Puanı Kaydet" }).click();
  await expect(page.locator("#teacherNotesList")).toContainText("Tecvid gelişimi");

  await switchTo(page, "student");
  await openStudentPage(page, "not");
  await expect(page.locator("#ogrenciNotlar")).toContainText("Tecvid gelişimi");
  await expect(page.locator("#ogrenciNotlar")).toContainText("Medleri çok iyi uyguluyor");
  await expect(page.locator("#ogrenciPuanKirilimi")).toContainText("Not: +3");
  expect(page.appErrors).toEqual([]);
});

test("teacher sets a weekly target → student sees it and the tracker counts towards it", async ({ page }) => {
  await loginTeacher(page);
  await openTeacherPage(page, "hedefler");
  await page.locator("#targetStudent").selectOption("stu-ali");
  await page.locator("#targetActivity").selectOption("kuran");
  await page.locator("#targetAmount").fill("20");
  await page.getByRole("button", { name: /Hedef.*Kaydet|Kaydet.*Hedef/ }).first().click();
  await expect(page.locator("#teacherTargetHistory, #targetMessage").first()).toContainText(/Kur'an Okuma|kaydedildi/);

  await switchTo(page, "student");
  await page.locator("#act_kuran").fill("10");
  await page.getByRole("button", { name: "Haftalık Çetelemi Kaydet ✅" }).click();
  await expect(page.locator("#trackerSuccessPopup")).toBeVisible();
  await page.getByRole("button", { name: "📊 Gelişimimi Gör" }).click();
  await openStudentPage(page, "hedefler");
  await expect(page.locator("#ogrenciHedefler")).toContainText("Kur'an Okuma");
  await expect(page.locator("#ogrenciHedefler")).toContainText("%50");
  expect(page.appErrors).toEqual([]);
});

test("teacher records a lesson with attendance → student sees it in 'Ders & Katılımım'", async ({ page }) => {
  await loginTeacher(page);
  await openTeacherPage(page, "derskatilim");
  await page.locator("#lessonSessionTitle").fill("Tecvid · İzhar");
  await page.locator("#lessonSessionTopic").fill("İzhar harfleri ve örnekler");
  const aliRow = page.locator("#lessonAttendanceInputs .attendance-row, #lessonAttendanceInputs > *", { hasText: "Ali Yılmaz" }).first();
  await aliRow.locator("select").selectOption("Geç Geldi");
  await page.getByRole("button", { name: "💾 Ders ve Katılımı Kaydet" }).click();
  // saved: the form is cleared and the lesson appears in the shared table with Ali's status
  await expect(page.locator("#lessonSessionTitle")).toHaveValue("");
  const row = page.locator("#dersKatilimBolumu tr", { hasText: "Tecvid · İzhar" });
  await expect(row).toContainText("Ali Yılmaz: 🕒 Geç Geldi");
  await expect(row).toContainText("Ayşe Kaya: ✓ Katıldı");

  await switchTo(page, "student");
  await openStudentPage(page, "derskatilim");
  await expect(page.locator("#studentLessonSessionsTable")).toContainText("Tecvid · İzhar");
  await expect(page.locator("#studentLessonSessionsTable")).toContainText("Geç Geldi");
  expect(page.appErrors).toEqual([]);
});

test("teacher updates the memorization chart → student sees the new level", async ({ page }) => {
  await loginTeacher(page);
  await openTeacherPage(page, "ezber");
  const cell = page.locator('#teacherMemorizationMatrixWrap input[data-sid="stu-ali"][data-field="arabic"][data-title="Fil Suresi"]');
  await cell.fill("4");
  await cell.press("Tab");
  await expect(page.locator("#memorizationAutosaveMsg")).toHaveText('"Fil Suresi" kaydedildi.');

  await switchTo(page, "student");
  await openStudentPage(page, "ezber");
  await page.locator("#studentMemSearch").fill("Fil");
  const wrap = page.locator("#studentMemorizationMatrixWrap");
  await expect(wrap).toContainText("Fil Suresi");
  await expect(wrap.locator("input")).toHaveCount(0); // read-only for students
  await expect(wrap).toContainText("4");
  expect(page.appErrors).toEqual([]);
});
