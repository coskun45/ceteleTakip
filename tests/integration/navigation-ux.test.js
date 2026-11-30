import { describe, it, expect } from "vitest";
import { loadApp, ANA_OGRETMEN_ID } from "../helpers/loadApp.js";

const TEACHER = { id: ANA_OGRETMEN_ID, email: "t@x.de", password: "secret1" };
const STUDENT_USER = { id: "u-stu-1", email: "s@x.de", password: "secret1" };
const STUDENT_ROW = { id: "stu-1", user_id: STUDENT_USER.id, full_name: "Ali Veli", grade: 5, quran_level: "Kur'an" };

function teacherSeed() {
  return {
    users: [TEACHER],
    session: { access_token: "t", user: { id: TEACHER.id, email: TEACHER.email } },
    tables: { profiles: [{ id: TEACHER.id, role: "teacher" }], students: [STUDENT_ROW] }
  };
}

function studentSeed() {
  return {
    users: [STUDENT_USER],
    session: { access_token: "s", user: { id: STUDENT_USER.id, email: STUDENT_USER.email } },
    tables: { profiles: [{ id: STUDENT_USER.id, role: "student" }], students: [STUDENT_ROW] }
  };
}

const current = (app, navId) => app.$(`#${navId} [aria-current="page"]`)?.dataset.tab;

describe("navigation", () => {
  it("renders grouped teacher menu and lands on the summary (home) page", async () => {
    const app = await loadApp({ seed: teacherSeed() });
    expect(app.visible("app")).toBe(true);
    expect(app.visible("teacherSummaryBox")).toBe(true);
    expect(app.$$("#teacherNav .nav-group").length).toBe(5);
    expect(current(app, "teacherNav")).toBe("ozet");
    expect(app.visible("teacherHomeBtn")).toBe(false);
    expect(app.visible("headerLogoutBtn")).toBe(true);
    // ana öğretmen "Öğretmen Ekle"yi görür
    expect(app.visible("ogretmenEkleButonu")).toBe(true);
    app.close();
  });

  it("marks the active tab, shows breadcrumb and writes the URL hash", async () => {
    const app = await loadApp({ seed: teacherSeed() });
    await app.call("teacherTab", "odevler");
    await app.flush();
    expect(app.visible("odevlerBolumu")).toBe(true);
    expect(app.visible("teacherSummaryBox")).toBe(false);
    expect(current(app, "teacherNav")).toBe("odevler");
    expect(app.text("teacherCrumbs")).toContain("Ödev");
    expect(app.text("teacherCrumbs")).toContain("📚 Ödevler");
    expect(app.visible("teacherHomeBtn")).toBe(true);
    expect(app.window.location.hash).toBe("#o/odevler");

    app.byId("teacherHomeBtn").click();
    await app.flush();
    expect(app.visible("teacherSummaryBox")).toBe(true);
    expect(app.window.location.hash).toBe("#o/ozet");
    app.close();
  });

  it("header groups open their menu on click and close on selection / outside click / Escape", async () => {
    const app = await loadApp({ seed: teacherSeed() });
    expect(app.visible("teacherNav")).toBe(true);
    const menu = app.byId("hnavMenu_odev");
    const groupBtn = app.$('#teacherNav [data-group="odev"] .hnav-btn');
    expect(menu.hidden).toBe(true);

    groupBtn.click();
    expect(menu.hidden).toBe(false);
    expect(groupBtn.getAttribute("aria-expanded")).toBe("true");

    // opening another group closes the first
    app.$('#teacherNav [data-group="takip"] .hnav-btn').click();
    expect(menu.hidden).toBe(true);
    expect(app.byId("hnavMenu_takip").hidden).toBe(false);

    // outside click closes
    app.byId("teacherPageNav").click();
    expect(app.byId("hnavMenu_takip").hidden).toBe(true);

    // Escape closes
    groupBtn.click();
    app.document.dispatchEvent(new app.window.KeyboardEvent("keydown", { key: "Escape" }));
    expect(menu.hidden).toBe(true);

    // selecting an item navigates, closes the menu and highlights the group
    groupBtn.click();
    menu.querySelector('[data-tab="odevgonder"]').click();
    await app.flush();
    expect(menu.hidden).toBe(true);
    expect(app.visible("odevGonderBolumu")).toBe(true);
    expect(groupBtn.classList.contains("active")).toBe(true);
    app.close();
  });

  it("student does not see the teacher header menu", async () => {
    const app = await loadApp({ seed: studentSeed() });
    expect(app.visible("teacherNav")).toBe(false);
    app.close();
  });

  it("browser back (popstate) reopens the previous page", async () => {
    const app = await loadApp({ seed: teacherSeed() });
    await app.call("teacherTab", "hedefler");
    await app.call("teacherTab", "ezber");
    await app.flush();
    app.window.history.replaceState(null, "", "#o/hedefler");
    app.window.dispatchEvent(new app.window.PopStateEvent("popstate"));
    await app.flush();
    expect(app.visible("ozelHedefBolumu")).toBe(true);
    expect(app.visible("ezberBolumu")).toBe(false);
    expect(current(app, "teacherNav")).toBe("hedefler");
    app.close();
  });

  it("student: overview cards only on home/progress tabs", async () => {
    const app = await loadApp({ seed: studentSeed() });
    expect(app.visible("ogrenciPaneli")).toBe(true);
    expect(current(app, "studentNav")).toBe("cetele");
    expect(app.visible("studentMotivationBanner")).toBe(true);

    app.call("ogrenciTab", "ezber");
    await app.flush();
    expect(app.visible("ogrEzberKart")).toBe(true);
    expect(app.visible("studentMotivationBanner")).toBe(false);
    expect(app.visible("ogrenciBildirimKutusu")).toBe(false);
    expect(app.visible("studentHomeBtn")).toBe(true);
    expect(app.window.location.hash).toBe("#s/ezber");

    app.call("ogrenciTab", "gelisim");
    await app.flush();
    expect(app.visible("studentMotivationBanner")).toBe(true);
    app.close();
  });

  it("logout hides header logout button and clears the hash", async () => {
    const app = await loadApp({ seed: teacherSeed() });
    await app.call("teacherTab", "raporlar");
    await app.call("logout");
    await app.flush();
    expect(app.visible("login")).toBe(true);
    expect(app.visible("headerLogoutBtn")).toBe(false);
    expect(app.window.location.hash).toBe("");
    app.close();
  });
});
