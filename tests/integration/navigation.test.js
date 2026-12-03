import { describe, it, expect, afterEach } from "vitest";
import { teacherApp, studentApp, appErrors, MAIN_TEACHER } from "../helpers/fixtures.js";

let app;
afterEach(() => {
  if (app) expect(appErrors(app)).toEqual([]);
  app?.close();
  app = null;
});

const TEACHER_SECTIONS = {
  siniflarim: "sinifYonetimiBolumu",
  ogrenciekle: "ogrenciEkleBolumu",
  ogrenciler: "ogrenciListesiBolumu",
  raporlar: "raporlarBolumu",
  hedefler: "ozelHedefBolumu",
  odevgonder: "odevGonderBolumu",
  odevler: "odevlerBolumu",
  puanlar: "puanAyarlariBolumu",
  notlar: "gelisimNotuBolumu",
  dersnotlari: "dersNotlariBolumu",
  derskatilim: "dersKatilimBolumu",
  ezber: "ezberBolumu",
  simge: "simgeBildirimBolumu",
  uygulamaayar: "uygulamaAyarBolumu",
  sifirlama: "sifirlamaBolumu"
};
const ALL_TEACHER_CARDS = ["teacherSummaryBox", "ogretmenEkleBolumu", ...Object.values(TEACHER_SECTIONS)];

describe("teacher navigation", () => {
  it("every tab shows exactly its own section and updates the nav label", async () => {
    app = await teacherApp({ user: MAIN_TEACHER }); // yönetici: yalnızca yöneticiye açık sayfalar dahil
    const order = app.g("TEACHER_PAGE_ORDER");
    for (const [tab, sectionId] of Object.entries(TEACHER_SECTIONS)) {
      await app.call("teacherTab", tab);
      await app.flush();
      const shown = ALL_TEACHER_CARDS.filter(id => app.visible(id));
      expect(shown, `tab ${tab}`).toEqual([sectionId]);
      expect(app.text("teacherCurrentPageLabel")).toBe(order.find(o => o.key === tab).label);
    }
  });

  it("tabs pre-fill their date inputs", async () => {
    app = await teacherApp();
    await app.call("teacherTab", "hedefler");
    expect(app.byId("targetStartDate").value).toBe("2026-11-23");
    expect(app.byId("targetEndDate").value).toBe("2026-11-29");
    await app.call("teacherTab", "odevgonder");
    expect(app.byId("homeworkStartDate").value).toBe("2026-11-25");
    expect(app.byId("homeworkDueDate").value).toBe("2026-12-02");
    await app.call("teacherTab", "raporlar");
    expect(app.byId("dailyReportDate").value).toBe("2026-11-25");
    await app.call("teacherTab", "dersnotlari");
    expect(app.byId("dersNotuTarih").value).toBe("2026-11-25");
  });

  it("'ogretmenekle' is refused for a normal teacher", async () => {
    app = await teacherApp();
    await app.call("teacherTab", "ogretmenekle");
    expect(app.log.alerts).toContain("Öğretmen yönetimi yalnızca yöneticiye açıktır.");
    expect(app.visible("ogretmenEkleBolumu")).toBe(false);
    expect(app.visible("teacherSummaryBox")).toBe(true);
  });

  it("admin-only pages (Puan Ayarları, Sıfırla) are hidden and refused for a normal teacher", async () => {
    app = await teacherApp();
    for (const tab of ["puanlar", "sifirlama"]) {
      expect(app.$(`#teacherNav [data-tab="${tab}"]`).style.display, tab).toBe("none");
      await app.call("teacherTab", tab);
      await app.flush();
      expect(app.visible(TEACHER_SECTIONS[tab]), tab).toBe(false);
      expect(app.visible("teacherSummaryBox")).toBe(true);
    }
  });

  it("'ogretmenekle' is shown for the main teacher", async () => {
    app = await teacherApp({ user: MAIN_TEACHER });
    await app.call("teacherTab", "ogretmenekle");
    expect(app.visible("ogretmenEkleBolumu")).toBe(true);
  });

  it("every page in TEACHER_PAGE_ORDER has a menu chip; 'Ana Sayfaya Dön' returns to the summary", async () => {
    app = await teacherApp();
    const order = app.g("TEACHER_PAGE_ORDER");
    for (const p of order) expect(app.$(`#teacherNav [data-tab="${p.key}"]`), p.key).toBeTruthy();
    // 'Öğretmen Ekle' chip is hidden for a normal teacher
    expect(app.visible("ogretmenEkleButonu")).toBe(false);
    await app.call("teacherTab", "siniflarim");
    app.byId("teacherHomeBtn").click();
    await app.flush();
    expect(app.visible("teacherSummaryBox")).toBe(true);
    expect(app.text("teacherCurrentPageLabel")).toBe(order[0].label);
  });

  it("clicking a nav button in the DOM switches the section (inline onclick wiring)", async () => {
    app = await teacherApp();
    const btn = app.$('#teacherNav [data-tab="ogrenciler"]');
    expect(btn).toBeTruthy();
    btn.click();
    await app.flush();
    expect(app.visible("ogrenciListesiBolumu")).toBe(true);
  });
});

const STUDENT_SECTIONS = {
  cetele: ["ogrCeteleKart"],
  gelisim: ["ogrGelisimKart"],
  hedefler: ["ogrHedeflerKart"],
  odev: ["ogrOdevlerKart", "ogrOdevGonderKart"],
  not: ["ogrNotlarKart"],
  dersnotlari: ["ogrDersNotlariKart"],
  derskatilim: ["ogrDersKatilimKart"],
  ezber: ["ogrEzberKart"]
};
const ALL_STUDENT_CARDS = Object.values(STUDENT_SECTIONS).flat();

describe("student navigation", () => {
  it("every tab shows exactly its own cards", async () => {
    app = await studentApp();
    const order = app.g("STUDENT_PAGE_ORDER");
    for (const [tab, ids] of Object.entries(STUDENT_SECTIONS)) {
      app.call("ogrenciTab", tab);
      await app.flush();
      expect(ALL_STUDENT_CARDS.filter(id => app.visible(id)), `tab ${tab}`).toEqual(ids);
      expect(app.text("studentCurrentPageLabel")).toBe(order.find(o => o.key === tab).label);
    }
  });

  it("student menu chips switch tabs and mark the active one", async () => {
    app = await studentApp();
    const order = app.g("STUDENT_PAGE_ORDER");
    app.$('#studentNav [data-tab="ezber"]').click();
    await app.flush();
    expect(app.visible("ogrEzberKart")).toBe(true);
    expect(app.$('#studentNav [aria-current="page"]').dataset.tab).toBe("ezber");
    app.byId("studentHomeBtn").click();
    await app.flush();
    expect(app.text("studentCurrentPageLabel")).toBe(order[0].label);
  });

  it("notification center shows the student's notification summary", async () => {
    app = await studentApp();
    app.call("ogrenciTab", "odev");
    await app.flush();
    app.call("openNotificationCenter");
    await app.flush();
    expect(app.visible("ogrenciBildirimKutusu")).toBe(true);
  });
});
