import { test, expect, seed, loginTeacher, openTeacherPage, openStudentPage, switchTo } from "./support/app.mjs";

// 1x1 PNG
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64"
);

test.describe("teacher reviews a homework with photos, video and a note", () => {
  test.use({ seedData: seed({
    homeworks: [{ id: "h1", student_id: "stu-ali", title: "Fatiha ezberi", description: "Fatiha'yı ezberle", assigned_at: "2026-11-20", due_date: "2026-11-30" }],
    homework_submissions: [{ id: "s1", homework_id: "h1", student_id: "stu-ali", answer_text: "Ezberledim", status: "submitted", submitted_at: "2026-11-24T10:00:00Z" }]
  }) });

  test("teacher sends Düzeltilecek with 2 photos + video + note; the student sees all of it", async ({ page, context }) => {
    await context.route(/fake\.storage/, route => route.fulfill({ contentType: "image/png", body: PNG }));
    await loginTeacher(page);
    await openTeacherPage(page, "odevler");

    const pending = page.locator("#teacherMenuHomeworkPendingSection");
    const bucketBtn = pending.locator(".hw-bucket-header-btn").first();
    if ((await bucketBtn.getAttribute("aria-expanded")) !== "true") await bucketBtn.click();
    // İlk akordeon ödev kartı, sonuncusu öğrencinin gönderimi (değerlendirme formu burada).
    await pending.getByRole("button", { name: /Ali Yılmaz — Fatiha ezberi/ }).last().click();

    await pending.locator('input[type=file][accept="image/*"][multiple]').setInputFiles([
      { name: "sayfa1.png", mimeType: "image/png", buffer: PNG },
      { name: "sayfa2.png", mimeType: "image/png", buffer: PNG }
    ]);
    await pending.locator('input[type=file][accept="video/*"][multiple]').setInputFiles([
      { name: "okuma.mp4", mimeType: "video/mp4", buffer: Buffer.alloc(2048) }
    ]);
    const items = page.locator("#reviewMediaList_rev_audio_s1 .review-media-item");
    await expect(items).toHaveCount(3);
    // yanlış eklenen dosya gönderilmeden kaldırılabilir
    await items.nth(1).getByRole("button", { name: /kaldır/ }).click();
    await expect(items).toHaveCount(2);

    await page.locator("#sub_not_s1").fill("Son ayeti tekrar et");
    await pending.getByRole("button", { name: "↩️ Öğrenciye Geri Gönder" }).click();
    await expect(page.locator("#toastBanner")).toHaveText("↩️ Ödev düzeltme için öğrenciye geri gönderildi!");

    await switchTo(page, "student");
    await openStudentPage(page, "odev");
    const list = page.locator("#ogrenciOdevler");
    await list.getByRole("button", { name: /Fatiha ezberi/ }).first().click();
    await expect(list).toContainText("Son ayeti tekrar et");
    await expect(list).toContainText("Ayşe Öğretmen");
    await expect(list.locator("img.attachment-preview-img")).toHaveCount(0);
    await list.getByRole("button", { name: /Görseli göster/ }).click();
    await expect(list.locator("img.attachment-preview-img")).toHaveCount(1);
    await expect(list.locator("video[playsinline]")).toHaveCount(1);
    expect(page.appErrors).toEqual([]);
  });
});
