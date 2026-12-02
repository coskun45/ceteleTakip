// Shared E2E helpers: replaces the Supabase CDN bundle with tests/fake-supabase.js
// and seeds an in-memory backend. The real backend is never contacted.
import { test as base, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const FAKE_SUPABASE = readFileSync(path.join(root, "tests", "fake-supabase.js"), "utf8");

export const TEACHER = { id: "teacher-1", email: "ogretmen@test.local", password: "ogretmen123" };
export const ADMIN = { id: "40b5f596-62ce-42f8-a84a-f66f2043339e", email: "yonetici@test.local", password: "yonetici123" };
export const STUDENT = { id: "user-ali", email: "ali@test.local", password: "ali12345" };

export function seed(extraTables = {}) {
  return {
    users: [TEACHER, STUDENT, ADMIN],
    tables: {
      profiles: [
        { id: TEACHER.id, full_name: "Ayşe Öğretmen", role: "teacher" },
        { id: ADMIN.id, full_name: "Yönetici", role: "admin" },
        { id: STUDENT.id, full_name: "Ali Yılmaz", role: "student" }
      ],
      students: [
        { id: "stu-ali", user_id: STUDENT.id, full_name: "Ali Yılmaz", grade: 3, quran_level: "Elif Ba" },
        { id: "stu-ayse", user_id: "user-ayse", full_name: "Ayşe Kaya", grade: 4, quran_level: "Kur'an" }
      ],
      activity_settings: [
        { activity_key: "kuran", activity_name: "Kur'an Okuma", unit: "sayfa", points_per_unit: 2, max_points: 0, max_amount: 0, max_weekly_amount: 0, is_active: true },
        { activity_key: "namaz", activity_name: "Namaz", unit: "vakit", points_per_unit: 1, max_points: 35, max_amount: 35, max_weekly_amount: 35, is_active: true }
      ],
      // Varsayılan: 5-A sınıfı, iki öğrenci bu sınıfta, öğretmen 5-A'ya yetkili.
      teacher_classes: [{ id: "cls-5a", teacher_id: ADMIN.id, name: "5-A", created_at: "2026-01-01T00:00:00Z" }],
      class_students: [
        { id: "cs-1", class_id: "cls-5a", student_id: "stu-ali" },
        { id: "cs-2", class_id: "cls-5a", student_id: "stu-ayse" }
      ],
      teacher_class_access: [{ teacher_id: TEACHER.id, class_id: "cls-5a" }],
      ...extraTables
    }
  };
}

export const test = base.extend({
  seedData: [seed(), { option: true }],
  page: async ({ page, seedData }, use) => {
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    // Block any real Supabase traffic.
    await page.route(/supabase\.co/, route => route.abort());
    await page.route(/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js/, route =>
      route.fulfill({ contentType: "application/javascript", body: FAKE_SUPABASE })
    );
    // Freeze the date (timers keep running) so week/month logic is deterministic.
    await page.clock.setFixedTime(new Date("2026-11-25T10:00:00+01:00"));
    await page.addInitScript(s => { window.__FAKE_SUPABASE_SEED__ = s; }, seedData);
    page.appErrors = errors;
    await use(page);
  }
});
export { expect };

export async function login(page, { type, email, password }) {
  await page.goto("/index.html");
  await fillLogin(page, { type, email, password });
}

async function fillLogin(page, { type, email, password }) {
  await page.locator("#agbOnayKutusu").check();
  await page.locator("#girisTuru").selectOption(type);
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.locator("#password").press("Enter"); // submits #loginForm
}

export async function loginTeacher(page, user = TEACHER) {
  await login(page, { type: "ogretmen", ...user });
  await expect(page.locator("#app")).toBeVisible();
}

export async function loginStudent(page) {
  await login(page, { type: "ogrenci", ...STUDENT });
  await expect(page.locator("#ogrenciPaneli")).toBeVisible();
}

/** Log out through the header button (no page reload, so the in-memory fake DB keeps its data). */
export async function logout(page) {
  await page.locator("#headerLogoutBtn").click();
  await expect(page.locator("#login")).toBeVisible();
}

/**
 * Switch user without reloading the page: what the teacher saved is still in the fake DB,
 * so a test can check what the student sees afterwards (and vice versa).
 */
export async function switchTo(page, role) {
  await logout(page);
  if (role === "teacher") {
    await fillLogin(page, { type: "ogretmen", ...TEACHER });
    await expect(page.locator("#app")).toBeVisible();
  } else {
    await fillLogin(page, { type: "ogrenci", ...STUDENT });
    await expect(page.locator("#ogrenciPaneli")).toBeVisible();
  }
}

/** Seed with an already signed-in user (simulates a page reload / opening a bookmarked link). */
export function seedWithSession(user, extraTables = {}) {
  return { ...seed(extraTables), session: { access_token: "fake-token", user: { id: user.id, email: user.email } } };
}

/** Open a student page through the student menu (desktop). */
export async function openStudentPage(page, key) {
  const chip = page.locator(`#studentNav [data-tab="${key}"]`).first();
  if (!(await chip.isVisible())) {
    const toggle = page.locator("#studentNav .snav-toggle, #studentNav [aria-haspopup]").first();
    if (await toggle.count()) await toggle.click();
  }
  await chip.click();
}

/** Open a teacher page through the grouped header menu, like a user would. */
export async function openTeacherPage(page, key) {
  const chip = page.locator(`#teacherNav [data-tab="${key}"]`).first();
  if (!(await chip.isVisible())) {
    const group = await chip.evaluate(el => el.closest(".hnav-group")?.dataset.group);
    await page.locator(`#teacherNav .hnav-group[data-group="${group}"] > .hnav-btn`).click();
  }
  await chip.click();
}
