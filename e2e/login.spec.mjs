import { test, expect, login, loginTeacher, loginStudent, TEACHER } from "./support/app.mjs";

test("login is blocked until the AGB checkbox is ticked", async ({ page }) => {
  await page.goto("/index.html");
  await page.locator("#girisTuru").selectOption("ogretmen");
  await page.locator("#email").fill(TEACHER.email);
  await page.locator("#password").fill(TEACHER.password);
  await page.locator("#password").press("Enter");
  await expect(page.locator("#message")).toContainText("AGB ve Datenschutzordnung");
  await expect(page.locator("#app")).toBeHidden();
});

test("wrong password shows the auth error", async ({ page }) => {
  await login(page, { type: "ogretmen", email: TEACHER.email, password: "yanlis" });
  await expect(page.locator("#message")).toHaveText("Giriş hatası: Invalid login credentials");
});

test("teacher logs in, sees the dashboard, and logs out", async ({ page }) => {
  await loginTeacher(page);
  await expect(page.locator("#login")).toBeHidden();
  await expect(page.locator("#teacherSummaryBox")).toBeVisible();
  await expect(page.locator("#sumStudents")).toHaveText("2");
  await expect(page.locator("#headerLogoutBtn")).toBeVisible();
  await page.locator("#headerLogoutBtn").click();
  await expect(page.locator("#login")).toBeVisible();
  await expect(page.locator("#app")).toBeHidden();
  expect(page.appErrors).toEqual([]);
});

test("student logs in and sees their panel", async ({ page }) => {
  await loginStudent(page);
  await expect(page.locator("#ogrenciAdi")).toHaveText("Hoş geldin, Ali Yılmaz!");
  await expect(page.locator("#ogrCeteleKart")).toBeVisible();
  await expect(page.locator("#act_kuran")).toBeVisible();
  expect(page.appErrors).toEqual([]);
});

test("a student account cannot use the teacher login", async ({ page }) => {
  await login(page, { type: "ogretmen", email: "ali@test.local", password: "ali12345" });
  await expect(page.locator("#message")).toHaveText("Bu hesap öğrenci hesabına ait. Lütfen 'Öğrenci Girişi' seçin.");
});
