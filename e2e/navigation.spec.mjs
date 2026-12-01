// URL / session behaviour in a real browser: reload keeps you signed in and on the same page,
// bookmarked links open the right page, browser back/forward work, and a student cannot open
// teacher pages through the URL.
import { test, expect, TEACHER, STUDENT, seedWithSession, openTeacherPage } from "./support/app.mjs";

test.describe("signed-in teacher", () => {
  test.use({ seedData: seedWithSession(TEACHER) });

  test("a bookmarked link opens that page directly", async ({ page }) => {
    await page.goto("/index.html#o/raporlar");
    await expect(page.locator("#app")).toBeVisible();
    await expect(page.locator("#raporlarBolumu")).toBeVisible();
    await expect(page.locator("#teacherSummaryBox")).toBeHidden();
    expect(page.appErrors).toEqual([]);
  });

  test("an unknown page in the URL falls back to the summary", async ({ page }) => {
    await page.goto("/index.html#o/gibtsnicht");
    await expect(page.locator("#teacherSummaryBox")).toBeVisible();
    expect(page.appErrors).toEqual([]);
  });

  test("reload keeps the session and the current page", async ({ page }) => {
    await page.goto("/index.html");
    await expect(page.locator("#app")).toBeVisible();
    await openTeacherPage(page, "hedefler");
    await expect(page).toHaveURL(/#o\/hedefler$/);
    await page.reload();
    await expect(page.locator("#ozelHedefBolumu")).toBeVisible();
    await expect(page.locator("#login")).toBeHidden();
    expect(page.appErrors).toEqual([]);
  });

  test("browser back and forward move between visited pages", async ({ page }) => {
    await page.goto("/index.html");
    await expect(page.locator("#app")).toBeVisible();
    await openTeacherPage(page, "odevler");
    await expect(page.locator("#odevlerBolumu")).toBeVisible();
    await openTeacherPage(page, "notlar");
    await expect(page.locator("#gelisimNotuBolumu")).toBeVisible();
    await page.goBack();
    await expect(page.locator("#odevlerBolumu")).toBeVisible();
    await page.goForward();
    await expect(page.locator("#gelisimNotuBolumu")).toBeVisible();
    expect(page.appErrors).toEqual([]);
  });

  test("logout clears the URL and the next visitor sees the login", async ({ page }) => {
    await page.goto("/index.html#o/odevler");
    await expect(page.locator("#odevlerBolumu")).toBeVisible();
    await page.locator("#headerLogoutBtn").click();
    await expect(page.locator("#login")).toBeVisible();
    await expect(page.locator("#app")).toBeHidden();
    expect(new URL(page.url()).hash).toBe("");
    expect(page.appErrors).toEqual([]);
  });
});

test.describe("signed-in student", () => {
  test.use({ seedData: seedWithSession(STUDENT) });

  test("a student link opens the student page", async ({ page }) => {
    await page.goto("/index.html#s/hedefler");
    await expect(page.locator("#ogrenciPaneli")).toBeVisible();
    await expect(page.locator("#ogrHedeflerKart, #ogrenciHedefler").first()).toBeVisible();
    expect(page.appErrors).toEqual([]);
  });

  test("a teacher link does not open teacher pages for a student", async ({ page }) => {
    await page.goto("/index.html#o/sifirlama");
    await expect(page.locator("#ogrenciPaneli")).toBeVisible();
    await expect(page.locator("#app")).toBeHidden();
    await expect(page.locator("#sifirlamaBolumu")).toBeHidden();
    expect(page.appErrors).toEqual([]);
  });
});
