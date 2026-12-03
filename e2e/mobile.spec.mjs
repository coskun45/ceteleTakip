// Mobile layout checks: bottom tab bar + sheet navigation, no horizontal overflow,
// touch-friendly sizes and card-style tables. Runs only in the mobile-* projects.
import { test, expect, seed, loginTeacher, loginStudent } from "./support/app.mjs";

const SHOTS = process.env.MOBILE_SHOTS; // set to a folder to save screenshots for visual review

const LESSON = {
  class_id: "cls-5a",
  id: "ls-1", lesson_date: "2026-11-24", title: "Tecvid Dersi · İhfa", topic_covered: "İhfa kuralı ve örnek okumalar",
  attendance: { "stu-ali": "Katıldı", "stu-ayse": "Geç Geldi" }, created_at: "2026-11-24T10:00:00Z"
};
test.use({ seedData: seed({ lesson_sessions: [LESSON] }) });

async function expectNoHorizontalOverflow(page, label) {
  const { sw, iw, offenders } = await page.evaluate(() => {
    const iw = window.innerWidth;
    const offenders = [...document.querySelectorAll("body *")]
      .filter(el => {
        if (!el.getClientRects().length || el.closest(".matrix-scroll-wrap, .m-sheet")) return false;
        const r = el.getBoundingClientRect();
        return r.right > iw + 1 && getComputedStyle(el).position !== "fixed";
      })
      .slice(0, 5)
      .map(el => `${el.tagName.toLowerCase()}#${el.id}.${[...el.classList].join(".")} → ${Math.round(el.getBoundingClientRect().right)}`);
    return { sw: document.documentElement.scrollWidth, iw, offenders };
  });
  expect(sw, `${label}: page wider than viewport (${offenders.join(", ")})`).toBeLessThanOrEqual(iw);
}

async function shot(page, name, testInfo) {
  if (!SHOTS) return;
  await page.screenshot({ path: `${SHOTS}/${testInfo.project.name}-${name}.png`, fullPage: false });
}

test("login screen fits the phone and inputs do not trigger iOS zoom", async ({ page }, testInfo) => {
  await page.goto("/index.html");
  await expectNoHorizontalOverflow(page, "login");
  for (const id of ["#girisTuru", "#email", "#password"]) {
    const fs = await page.locator(id).evaluate(el => parseFloat(getComputedStyle(el).fontSize));
    expect(fs, id).toBeGreaterThanOrEqual(16);
    const box = await page.locator(id).boundingBox();
    expect(box.height, id).toBeGreaterThanOrEqual(44);
  }
  await expect(page.locator("#mobileTabBar")).toBeHidden();
  await shot(page, "login", testInfo);
});

test("teacher uses the bottom tab bar and sheets to reach every page", async ({ page }, testInfo) => {
  test.setTimeout(90_000); // visits every page
  await loginTeacher(page);
  const bar = page.locator("#mobileTabBar");
  await expect(bar).toBeVisible();
  await expect(page.locator("#teacherNav")).toBeHidden();
  await expect(bar.locator('.m-tab[data-tab="ozet"]')).toHaveAttribute("aria-current", "page");
  await expectNoHorizontalOverflow(page, "teacher summary");
  await shot(page, "teacher-summary", testInfo);

  for (const btn of await bar.locator(".m-tab").all()) {
    expect((await btn.boundingBox()).height).toBeGreaterThanOrEqual(44);
  }

  const pages = {
    siniflarim: ["sinif", "#sinifYonetimiBolumu"], ogrenciler: ["sinif", "#ogrenciListesiBolumu"],
    ogrenciekle: ["sinif", "#ogrenciEkleBolumu"], odevgonder: ["odev", "#odevGonderBolumu"],
    odevler: ["odev", "#odevlerBolumu"], derskatilim: ["takip", "#dersKatilimBolumu"],
    hedefler: ["takip", "#ozelHedefBolumu"], ezber: ["takip", "#ezberBolumu"], notlar: ["takip", "#gelisimNotuBolumu"],
    dersnotlari: ["takip", "#dersNotlariBolumu"], raporlar: ["takip", "#raporlarBolumu"]
  };
  const sheet = page.locator("#mobileSheet");
  for (const [key, [group, section]] of Object.entries(pages)) {
    await bar.locator(`.m-tab[data-group="${group}"]`).click();
    await expect(sheet).toBeVisible();
    await sheet.locator(`.m-sheet-item[data-tab="${key}"]`).click();
    await expect(sheet).toBeHidden();
    await expect(page.locator(section), key).toBeVisible();
    await expect(bar.locator(`.m-tab[data-group="${group}"]`), key).toHaveAttribute("aria-current", "page");
    await expectNoHorizontalOverflow(page, key);
    if (["ogrenciler", "odevgonder", "derskatilim", "ezber", "hedefler"].includes(key)) await shot(page, `teacher-${key}`, testInfo);
  }

  // Öğretmen yönetimi, puan ayarları ve sıfırlama yalnızca yöneticiye açık: normal öğretmende
  // "Ayarlar" grubunda tek sayfa (Simge) kalır ve sekme doğrudan ona gider.
  const ayar = bar.locator('.m-tab[data-group="ayar"]');
  await expect(ayar).toHaveAttribute("data-tab", "simge");
  await ayar.click();
  await expect(sheet).toBeHidden();
  await expect(page.locator("#simgeBildirimBolumu")).toBeVisible();
  // Escape and the backdrop close the sheet.
  await bar.locator('.m-tab[data-group="sinif"]').click();
  await expect(sheet).toBeVisible();
  await shot(page, "teacher-sheet", testInfo);
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await bar.locator('.m-tab[data-group="takip"]').click();
  await page.locator(".m-sheet-backdrop").click({ position: { x: 20, y: 20 } });
  await expect(sheet).toBeHidden();

  // Home tab goes back to the summary.
  await bar.locator('.m-tab[data-tab="ozet"]').click();
  await expect(page.locator("#teacherSummaryBox")).toBeVisible();
  expect(page.appErrors).toEqual([]);
});

test("teacher lesson table becomes cards on mobile", async ({ page }, testInfo) => {
  await loginTeacher(page);
  await page.locator('#mobileTabBar .m-tab[data-group="takip"]').click();
  await page.locator('#mobileSheet .m-sheet-item[data-tab="derskatilim"]').click();
  const table = page.locator("#teacherLessonSessionsTable table.lesson-table");
  await expect(table).toBeVisible();
  await expect(table.locator("thead")).toBeHidden();
  await expect(table.locator("td").first()).toHaveAttribute("data-label", "Ders Tarihi");
  await table.scrollIntoViewIfNeeded();
  await expectNoHorizontalOverflow(page, "lesson table");
  await shot(page, "teacher-lesson-cards", testInfo);
});

test("student uses the bottom tab bar and the 'Daha' sheet", async ({ page }, testInfo) => {
  test.setTimeout(90_000); // visits every page
  await loginStudent(page);
  const bar = page.locator("#mobileTabBar");
  await expect(bar).toBeVisible();
  await expect(page.locator("#studentNav")).toBeHidden();
  await expect(bar.locator('.m-tab[data-tab="cetele"]')).toHaveAttribute("aria-current", "page");
  await expect(page.locator("#ogrCeteleKart")).toBeVisible();
  await expectNoHorizontalOverflow(page, "student cetele");
  await shot(page, "student-cetele", testInfo);

  // Save bar sits above the tab bar, never under it.
  const save = await page.locator("#trackerSaveBtn").boundingBox();
  const barBox = await bar.boundingBox();
  if (save.y + save.height > barBox.y - 1) {
    // sticky bar is pinned: it must end at the top edge of the tab bar
    expect(save.y + save.height).toBeLessThanOrEqual(barBox.y + 1);
  }

  for (const [key, section] of [["gelisim", "#ogrGelisimKart"], ["odev", "#ogrOdevlerKart"], ["hedefler", "#ogrHedeflerKart"]]) {
    await bar.locator(`.m-tab[data-tab="${key}"]`).click();
    await expect(page.locator(section)).toBeVisible();
    await expect(bar.locator(`.m-tab[data-tab="${key}"]`)).toHaveAttribute("aria-current", "page");
    await expectNoHorizontalOverflow(page, key);
    await shot(page, `student-${key}`, testInfo);
  }

  const sheet = page.locator("#mobileSheet");
  for (const [key, section] of [["ezber", "#ogrEzberKart"], ["not", "#ogrNotlarKart"], ["dersnotlari", "#ogrDersNotlariKart"], ["derskatilim", "#ogrDersKatilimKart"]]) {
    await bar.locator('.m-tab[data-group="more"]').click();
    await expect(sheet).toBeVisible();
    await sheet.locator(`.m-sheet-item[data-tab="${key}"]`).click();
    await expect(page.locator(section)).toBeVisible();
    await expect(bar.locator('.m-tab[data-group="more"]')).toHaveAttribute("aria-current", "page");
    await expectNoHorizontalOverflow(page, key);
    await shot(page, `student-${key}`, testInfo);
  }
  await expect(page.locator("#studentLessonSessionsTable thead")).toBeHidden();
  expect(page.appErrors).toEqual([]);
});

test("logout hides the tab bar", async ({ page }) => {
  await loginStudent(page);
  await expect(page.locator("#mobileTabBar")).toBeVisible();
  await page.locator("#headerLogoutBtn").click();
  await expect(page.locator("#login")).toBeVisible();
  await expect(page.locator("#mobileTabBar")).toBeHidden();
});

test("tablet width: student menu is a dropdown, not a scrolling chip row", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 820, height: 1100 });
  await loginStudent(page);
  const toggle = page.locator("#studentNavToggle");
  await expect(page.locator("#mobileTabBar")).toBeHidden();
  await expect(toggle).toBeVisible();
  await expect(toggle).toContainText("Çetele Gir");
  await expect(page.locator('#studentNavGroups [data-tab="ezber"]')).toBeHidden();
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await shot(page, "tablet-student-dropdown", testInfo);
  await page.locator('#studentNavGroups [data-tab="ezber"]').click();
  await expect(page.locator("#ogrEzberKart")).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(toggle).toContainText("Ezber Çizelgem");
  await toggle.click();
  await page.keyboard.press("Escape");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expectNoHorizontalOverflow(page, "tablet");
});

test.describe("weekly homework tracking (Haftalık Ödev Takibi)", () => {
  const A = { id: "wa-1", title: "Yasin Suresi Ezberi", description: "", week_start: "2026-11-23", week_end: "2026-11-29", due_date: "2026-11-29", created_by: "teacher-1", created_by_name: "Ayşe Öğretmen", created_at: "2026-11-23T08:00:00Z", archived_at: null };
  const B = { ...A, id: "wa-2", title: "Kitap Okuma", week_start: "2026-11-16", week_end: "2026-11-22", due_date: "2026-11-22", created_at: "2026-11-16T08:00:00Z" };
  test.use({ seedData: seed({
    homework_assignments: [A, B],
    homework_assignment_classes: [{ assignment_id: "wa-1", class_id: "cls-5a", class_name: "5-A" }, { assignment_id: "wa-2", class_id: "cls-5a", class_name: "5-A" }],
    homeworks: [
      { id: "wh-1", student_id: "stu-ali", title: A.title, description: "", assigned_at: "2026-11-23", due_date: "2026-11-29", assignment_id: "wa-1", class_id: "cls-5a" },
      { id: "wh-2", student_id: "stu-ayse", title: A.title, description: "", assigned_at: "2026-11-23", due_date: "2026-11-29", assignment_id: "wa-1", class_id: "cls-5a" },
      { id: "wh-3", student_id: "stu-ali", title: B.title, description: "", assigned_at: "2026-11-16", due_date: "2026-11-22", assignment_id: "wa-2", class_id: "cls-5a" }
    ],
    homework_submissions: [{ id: "s-1", homework_id: "wh-1", student_id: "stu-ali", answer_text: "x", status: "reviewed", submitted_at: "2026-11-24T09:00:00Z" }]
  }) });

  for (const [label, size] of [["phone", null], ["tablet", { width: 820, height: 1100 }]]) {
    test(`18 ${label}: teacher and student week/homework accordions open and close without overflow`, async ({ page }, testInfo) => {
      if (size) await page.setViewportSize(size);
      await loginTeacher(page);
      await page.evaluate(() => window.teacherTab("haftalikodev"));
      const week = page.locator('#weeklyHwWeeks > .weekly-week[data-week="2026-11-23"]');
      const btn = week.locator(".weekly-week-btn");
      await expect(btn).toBeVisible();
      expect((await btn.boundingBox()).height).toBeGreaterThanOrEqual(44);
      await expect(week.locator(".weekly-week-body")).toBeHidden();
      await btn.tap();
      await expect(week.locator(".weekly-week-body")).toBeVisible();
      const itemBtn = week.locator(".weekly-hw-item-btn").first();
      expect((await itemBtn.boundingBox()).height).toBeGreaterThanOrEqual(44);
      await itemBtn.tap();
      await expect(week.locator(".weekly-hw-row")).toHaveCount(2);
      await week.locator('.weekly-hw-filter[data-filter="missing"]').tap();
      await expect(week.locator('.weekly-hw-row[data-student-id="stu-ali"]')).toBeHidden();
      await expectNoHorizontalOverflow(page, `${label} teacher weekly homework`);
      await shot(page, `${label}-teacher-weekly-homework`, testInfo);
      await page.locator('#weeklyHwWeeks > .weekly-week[data-week="2026-11-16"] .weekly-week-btn').tap();
      await expect(week.locator(".weekly-week-body")).toBeHidden();

      await page.locator("#headerLogoutBtn").click();
      await page.locator("#agbOnayKutusu").check();
      await page.locator("#girisTuru").selectOption("ogrenci");
      await page.locator("#email").fill("ali@test.local");
      await page.locator("#password").fill("ali12345");
      await page.locator("#password").press("Enter");
      await expect(page.locator("#ogrenciPaneli")).toBeVisible();
      await page.evaluate(() => window.ogrenciTab("haftalikodev"));
      const sweek = page.locator('#ogrenciHaftalikOdevler > .weekly-week[data-week="2026-11-23"]');
      await expect(sweek.locator(".weekly-week-body")).toBeHidden();
      await sweek.locator(".weekly-week-btn").tap();
      await expect(sweek).toContainText("Onaylandı");
      await sweek.locator(".weekly-hw-item-btn").first().tap();
      await expect(sweek.locator(".weekly-hw-item-body").first()).toBeVisible();
      await expectNoHorizontalOverflow(page, `${label} student weekly homework`);
      await shot(page, `${label}-student-weekly-homework`, testInfo);
      await sweek.locator(".weekly-week-btn").tap();
      await expect(sweek.locator(".weekly-week-body")).toBeHidden();
      expect(page.appErrors).toEqual([]);
    });
  }
});

test.describe("weekly tracker history (Haftalık Çetele Geçmişi)", () => {
  test.use({ seedData: seed({
    daily_activity_logs: [
      { id: "l1", student_id: "stu-ali", activity_key: "kuran", amount: 4, activity_date: "2026-11-09" },
      { id: "l2", student_id: "stu-ayse", activity_key: "namaz", amount: 5, activity_date: "2026-11-10" }
    ],
    student_activity_targets: [{ id: "t1", student_id: "stu-ali", activity_key: "kuran", weekly_target: 8 }]
  }) });

  for (const [label, size] of [["phone", null], ["tablet", { width: 820, height: 1100 }]]) {
    test(`${label}: week and student accordions open and close without overflow`, async ({ page }, testInfo) => {
      if (size) await page.setViewportSize(size);
      await loginTeacher(page);
      await page.evaluate(() => window.teacherTab("raporlar"));
      const list = page.locator("#teacherClassWeeklyHistory");
      const week = list.locator('[data-week="2026-11-09"]');
      await expect(week).toBeVisible();
      const weekBody = week.locator(":scope > .sub-accordion-body");
      await expect(weekBody).toBeHidden();

      await week.locator(":scope > .sub-accordion-btn").click();
      await expect(weekBody).toBeVisible();
      const ali = week.locator('[data-sid="stu-ali"]');
      await ali.locator(":scope > .sub-accordion-btn").click();
      await expect(ali.locator(":scope > .sub-accordion-body")).toContainText("Hedef: 4/8 (%50)");
      expect((await ali.locator(":scope > .sub-accordion-btn").boundingBox()).height).toBeGreaterThanOrEqual(44);
      await expectNoHorizontalOverflow(page, `${label} weekly history`);
      await shot(page, `${label}-weekly-history`, testInfo);

      await week.locator(":scope > .sub-accordion-btn").click();
      await expect(weekBody).toBeHidden();
    });
  }
});
