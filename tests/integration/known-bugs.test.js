// Known bugs found while writing the suite. Each is an `it.fails` test:
// it PASSES while the bug exists and FAILS once the bug is fixed —
// then change `it.fails` to `it` so the fix stays protected.
import { describe, it, expect, afterEach } from "vitest";
import { teacherApp, studentApp, appErrors, baseSeed, MAIN_TEACHER } from "../helpers/fixtures.js";

let app;
afterEach(() => { app?.close(); app = null; });

describe("BUG: apostrophes in names break inline onclick/oninput handlers", () => {
  // Cause: handlers are built as onclick="fn('${escapeHTML(name)}')". escapeHTML turns ' into &#39;,
  // but the browser decodes the attribute back to ' before compiling the JS → SyntaxError.
  // Fix idea: pass values via data-* attributes (as deleteTeacherClass already does) or JSON.stringify.

  it("tracker weekly cap is enforced while typing for an activity named with an apostrophe", async () => {
    const seed = baseSeed();
    seed.tables.activity_settings.find(a => a.activity_key === "namaz").activity_name = "Sabah Namaz'ı";
    app = await studentApp({ seed });
    const input = app.byId("act_namaz");
    input.value = "99";
    input.dispatchEvent(new app.window.Event("input"));
    expect(appErrors(app)).toEqual([]);
    expect(input.value).toBe("35");
  });

  it("'Öğrenciyi Sil' works for a student named with an apostrophe", async () => {
    const seed = baseSeed();
    seed.tables.students[0].full_name = "Ali D'Ağ";
    app = await teacherApp({ seed, user: MAIN_TEACHER }); // silme yalnızca yönetici
    app.$$(".student-mini-card")[0].click();
    await app.flush();
    app.$$("button").find(b => b.textContent.includes("Öğrenciyi Sil")).click();
    await app.flush();
    expect(appErrors(app)).toEqual([]);
    expect(app.fake.rows("students").some(s => s.full_name === "Ali D'Ağ")).toBe(false);
  });

  it("'Şifre Yenile' works for a student named with an apostrophe", async () => {
    const seed = baseSeed();
    seed.tables.students[0].full_name = "Ali D'Ağ";
    app = await teacherApp({ seed, prompt: "yeniSifre1" });
    app.$$(".student-mini-card")[0].click();
    await app.flush();
    app.$$("button").find(b => b.textContent.includes("Şifre Yenile")).click();
    await app.flush();
    expect(appErrors(app)).toEqual([]);
    expect(app.fake.state.calls.some(c => c.type === "rpc")).toBe(true);
  });
});
