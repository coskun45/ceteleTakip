import { test, expect, loginStudent, seed } from "./support/app.mjs";

test.describe("homework search and ordering", () => {
  test.use({ seedData: seed({
    homeworks: [
      { id: "h1", student_id: "stu-ali", title: "Eski ödev", description: "Fatiha ezberi", assigned_at: "2026-11-01", due_date: "2026-11-30" },
      { id: "h2", student_id: "stu-ali", title: "Yeni ödev", description: "Kompozisyon yaz", assigned_at: "2026-11-25", due_date: "2026-12-05" },
      { id: "h3", student_id: "stu-ali", title: "Orta ödev", description: "Okuma", assigned_at: "2026-11-10", due_date: "2026-12-01" }
    ],
    homework_submissions: [
      // h1 eski verildi ama en son gönderim ona ait → güncellemeye göre en üstte olmalı.
      { id: "s1", homework_id: "h1", student_id: "stu-ali", answer_text: "Hocam ezberledim", submitted_at: "2026-11-28T10:00:00Z", status: "submitted" },
      { id: "s3", homework_id: "h3", student_id: "stu-ali", answer_text: "Okudum", submitted_at: "2026-11-12T10:00:00Z", status: "submitted" }
    ]
  }) });

  test("lists newest activity first and filters by message text", async ({ page }) => {
    await loginStudent(page);
    await page.locator("#studentNav [data-tab='odev']").click();
    await expect(page.locator("#ogrOdevlerKart")).toBeVisible();

    const pendingCards = page.locator("#ogrenciOdevler .hw-bucket-section").nth(2).locator(".sub-accordion-card");
    await expect(pendingCards).toHaveCount(2);
    await expect(pendingCards.nth(0)).toContainText("Eski ödev");
    await expect(pendingCards.nth(1)).toContainText("Orta ödev");

    // Mesaj içeriğinde arama (öğrencinin gönderdiği yanıt)
    await page.locator("#studentHwSearch").fill("EZBERLEDİM");
    await expect(page.locator("#studentHwSearchInfo")).toHaveText("1 sonuç bulundu");
    await expect(page.locator("#ogrenciOdevler .sub-accordion-card:visible")).toHaveCount(1);
    await expect(page.locator("#ogrenciOdevler .sub-accordion-card:visible")).toContainText("Eski ödev");

    await page.locator("#studentHwSearch").fill("bulunmayan-kelime");
    await expect(page.locator("#studentHwSearchInfo")).toHaveText("Sonuç bulunamadı");

    await page.locator("#studentHwSearch").fill("");
    await expect(page.locator("#ogrenciOdevler .sub-accordion-card")).toHaveCount(3);
    expect(page.appErrors).toEqual([]);
  });
});
