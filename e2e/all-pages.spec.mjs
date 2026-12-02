// Real-browser regression sweep: every page of both roles, with data in every table.
// Fails on uncaught errors, console errors, broken template text ("undefined", "NaN", ...)
// and on pages wider than the window. New pages are picked up from TEACHER_PAGE_ORDER /
// STUDENT_PAGE_ORDER automatically.
import { test, expect, seed, TEACHER, STUDENT, loginTeacher, loginStudent } from "./support/app.mjs";

const DATA = {
  daily_activity_logs: [
    { id: "l1", student_id: "stu-ali", activity_key: "kuran", amount: 4, activity_date: "2026-11-24" },
    { id: "l2", student_id: "stu-ali", activity_key: "namaz", amount: 5, activity_date: "2026-11-25" },
    { id: "l3", student_id: "stu-ali", activity_key: "kuran", amount: 2, activity_date: "2026-11-03" }
  ],
  student_activity_targets: [{ id: "t1", student_id: "stu-ali", activity_key: "kuran", weekly_target: 8 }],
  homeworks: [
    { id: "h1", student_id: "stu-ali", title: "Fatiha", description: "Oku", assigned_at: "2026-11-20T08:00:00Z", due_date: "2026-11-27" },
    { id: "h2", student_id: "stu-ali", title: "İhlas", description: "Ezberle", assigned_at: "2026-11-21T08:00:00Z", due_date: "2026-11-22" }
  ],
  homework_submissions: [
    { id: "s1", homework_id: "h1", student_id: "stu-ali", answer_text: "Yaptım", status: "submitted", submitted_at: "2026-11-24T09:00:00Z" }
  ],
  memory_records: [{ id: "n1", student_id: "stu-ali", title: "Tecvid", content: "Güzel", points: 2, created_at: "2026-11-24T10:00:00Z" }],
  lesson_sessions: [{ id: "ls1", lesson_date: "2026-11-22", title: "Elif Ba", topic_covered: "Harfler", attendance: { "stu-ali": "Katıldı" }, created_at: "2026-11-22T10:00:00Z" }],
  lesson_materials: [{ id: "m1", title: "Harfler", description: "[Tarih: 2026-11-20] Elif, Be", created_at: "2026-11-20T10:00:00Z" }],
  memorization_items: [{ id: "stu-ali__fil", student_id: "stu-ali", category: "Namaz Sure/Dua", title: "Fil Suresi", arabic_level: 3.5, turkish_level: 2 }],
  teacher_classes: [{ id: "c1", teacher_id: TEACHER.id, name: "Hafızlık", created_at: "2026-01-01" }],
  class_students: [{ id: "cs1", class_id: "c1", student_id: "stu-ali" }],
  teacher_class_access: [{ teacher_id: TEACHER.id, class_id: "c1" }]
};
test.use({ seedData: seed(DATA) });

const BROKEN = /\bundefined\b|\bNaN\b|\[object Object\]|\bnull\b|Invalid Date/;

async function checkPage(page, label, consoleErrors) {
  const problems = await page.evaluate(src => {
    const re = new RegExp(src);
    const out = [];
    const text = document.body.innerText; // only rendered (visible) text
    text.split("\n").forEach(line => { if (re.test(line)) out.push("text: " + line.trim()); });
    if (document.documentElement.scrollWidth > window.innerWidth + 1) {
      out.push(`page is ${document.documentElement.scrollWidth}px wide in a ${window.innerWidth}px window`);
    }
    return out;
  }, BROKEN.source);
  expect(problems, label).toEqual([]);
  expect(page.appErrors, label).toEqual([]);
  expect(consoleErrors, label).toEqual([]);
}

function collectConsoleErrors(page) {
  const errors = [];
  page.on("console", msg => {
    if (msg.type() !== "error") return;
    const t = msg.text();
    // blocked/aborted network requests are expected: the real backend is never contacted
    if (/Failed to load resource|net::ERR_FAILED|ERR_ABORTED/.test(t)) return;
    errors.push(t);
  });
  return errors;
}

test("teacher: every page renders cleanly", async ({ page }) => {
  test.setTimeout(90_000);
  const consoleErrors = collectConsoleErrors(page);
  await loginTeacher(page);
  const pages = await page.evaluate(() => TEACHER_PAGE_ORDER.filter(p => !p.mainOnly).map(p => p.key));
  expect(pages.length).toBeGreaterThan(10);
  for (const key of pages) {
    await page.evaluate(k => teacherTab(k), key);
    await expect(page).toHaveURL(new RegExp(`#o/${key}$`));
    await page.waitForLoadState("networkidle");
    await checkPage(page, `teacher page ${key}`, consoleErrors);
  }
});

test("student: every page renders cleanly", async ({ page }) => {
  test.setTimeout(60_000);
  const consoleErrors = collectConsoleErrors(page);
  await loginStudent(page);
  const pages = await page.evaluate(() => STUDENT_PAGE_ORDER.map(p => p.key));
  for (const key of pages) {
    await page.evaluate(k => ogrenciTab(k), key);
    await expect(page).toHaveURL(new RegExp(`#s/${key}$`));
    await page.waitForLoadState("networkidle");
    await checkPage(page, `student page ${key}`, consoleErrors);
  }
});

test("teacher: student card sections render cleanly", async ({ page }) => {
  const consoleErrors = collectConsoleErrors(page);
  await loginTeacher(page);
  await page.evaluate(() => teacherTab("ogrenciler"));
  await page.locator('.student-mini-card[data-sid="stu-ali"]').click();
  const panel = page.locator("#studentMiniDetailPanel");
  await expect(panel).toContainText("Ali Yılmaz");
  for (const label of ["📚 Öğrencinin Ödevleri", "🎯 Hedefleri & Çetelesi", "📁 Gelişim Dosyası"]) {
    await panel.getByRole("button", { name: label }).click();
    await expect(page.locator("#studentCardDynamicSection")).not.toContainText("yükleniyor");
    await expect(page.locator("#studentCardDynamicSection")).not.toContainText("hazırlanıyor");
    await checkPage(page, `student card: ${label}`, consoleErrors);
  }
});

test("static files referenced by the page all exist", async ({ page, request }) => {
  await page.goto("/index.html");
  const urls = await page.evaluate(() => [
    ...[...document.querySelectorAll("link[href]")].map(l => l.getAttribute("href")),
    ...[...document.querySelectorAll("script[src]")].map(s => s.getAttribute("src"))
  ].filter(u => u && !/^(https?:|data:|blob:)/.test(u)));
  for (const u of new Set(urls)) {
    const res = await request.get("/" + u.replace(/^\.?\//, ""));
    expect(res.status(), u).toBe(200);
  }
  // the PWA manifest's icons must exist too
  const manifest = await (await request.get("/manifest.json")).json();
  for (const icon of manifest.icons || []) {
    expect((await request.get("/" + icon.src.replace(/^\.?\//, ""))).status(), icon.src).toBe(200);
  }
});
