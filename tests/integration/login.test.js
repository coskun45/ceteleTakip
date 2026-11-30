import { describe, it, expect, afterEach } from "vitest";
import { loadApp } from "../helpers/loadApp.js";
import {
  baseSeed, loginViaForm, teacherApp, studentApp,
  TEACHER, MAIN_TEACHER, STUDENT_USER, ORPHAN_USER
} from "../helpers/fixtures.js";

let app;
afterEach(() => app?.close());

describe("login form validation (girisYap)", () => {
  it("requires the AGB/Datenschutz checkbox", async () => {
    app = await loadApp({ seed: baseSeed() });
    await loginViaForm(app, { type: "ogretmen", email: TEACHER.email, password: TEACHER.password, agb: false });
    expect(app.text("message")).toContain("AGB ve Datenschutzordnung");
    expect(app.fake.state.calls.filter(c => c.type === "auth")).toEqual([]);
    expect(app.visible("app")).toBe(false);
  });

  it("requires a login type", async () => {
    app = await loadApp({ seed: baseSeed() });
    await loginViaForm(app, { type: "", email: TEACHER.email, password: TEACHER.password });
    expect(app.text("message")).toBe("Lütfen giriş türünü seçin.");
  });

  it("requires email and password", async () => {
    app = await loadApp({ seed: baseSeed() });
    await loginViaForm(app, { type: "ogretmen", email: "  ", password: "" });
    expect(app.text("message")).toBe("Lütfen e-posta ve şifre girin.");
    await loginViaForm(app, { type: "ogrenci", email: "x@y.z", password: "" });
    expect(app.text("message")).toBe("Lütfen e-posta ve şifre girin.");
  });

  it("shows the auth error for wrong credentials", async () => {
    app = await loadApp({ seed: baseSeed() });
    await loginViaForm(app, { type: "ogretmen", email: TEACHER.email, password: "yanlis" });
    expect(app.text("message")).toBe("Giriş hatası: Invalid login credentials");
    expect(app.visible("login")).toBe(true);
  });
});

describe("teacher login", () => {
  it("opens the teacher panel with students and the summary view", async () => {
    app = await teacherApp();
    expect(app.visible("login")).toBe(false);
    expect(app.visible("app")).toBe(true);
    expect(app.visible("ogrenciPaneli")).toBe(false);
    expect(app.g("aktifOgretmenUserId")).toBe(TEACHER.id);
    expect(app.g("aktifOgrenciId")).toBe(null);
    expect(app.g("tumOgrenciListesi").map(s => s.full_name)).toEqual(["Ali Yılmaz", "Ayşe Kaya"]);
    expect(app.visible("teacherSummaryBox")).toBe(true);
    expect(app.text("teacherCurrentPageLabel")).toBe("📋 Kontrol Özeti");
    // only active activities are loaded
    expect(app.g("aktifEtkinlikListesi").map(a => a.activity_key).sort()).toEqual(["kuran", "namaz"]);
    // date inputs pre-filled with today
    expect(app.byId("lessonSessionDate").value).toBe("2026-11-25");
  });

  it("hides the 'Öğretmen Ekle' button for a normal teacher", async () => {
    app = await teacherApp();
    expect(app.byId("ogretmenEkleButonu").style.display).toBe("none");
  });

  it("shows the 'Öğretmen Ekle' button for the main teacher", async () => {
    app = await teacherApp({ user: MAIN_TEACHER });
    expect(app.byId("ogretmenEkleButonu").style.display).toBe("inline-block");
  });

  it("accepts role names case-insensitively from profiles", async () => {
    const seed = baseSeed();
    seed.tables.profiles.find(p => p.id === TEACHER.id).role = "TEACHER";
    app = await teacherApp({ seed });
    expect(app.visible("app")).toBe(true);
  });

  it("rejects a student account on the teacher login and signs out", async () => {
    app = await loadApp({ seed: baseSeed() });
    await loginViaForm(app, { type: "ogretmen", email: STUDENT_USER.email, password: STUDENT_USER.password });
    expect(app.text("message")).toBe("Bu hesap öğrenci hesabına ait. Lütfen 'Öğrenci Girişi' seçin.");
    expect(app.visible("app")).toBe(false);
    expect(app.fake.state.calls.some(c => c.type === "auth" && c.op === "signOut")).toBe(true);
  });

  it("rejects an account without any role", async () => {
    app = await loadApp({ seed: baseSeed() });
    await loginViaForm(app, { type: "ogretmen", email: ORPHAN_USER.email, password: ORPHAN_USER.password });
    expect(app.text("message")).toBe("Bu hesaba öğretmen yetkisi tanımlanmamış. Lütfen ana öğretmenle iletişime geçin.");
  });

  it("treats a user found only in students (no profile) as a student", async () => {
    const seed = baseSeed();
    seed.tables.profiles = seed.tables.profiles.filter(p => p.id !== STUDENT_USER.id);
    app = await loadApp({ seed });
    await loginViaForm(app, { type: "ogretmen", email: STUDENT_USER.email, password: STUDENT_USER.password });
    expect(app.text("message")).toBe("Bu hesap öğrenci hesabına ait. Lütfen 'Öğrenci Girişi' seçin.");
  });
});

describe("student login", () => {
  it("opens the student panel with profile info and the current week", async () => {
    app = await studentApp();
    expect(app.visible("login")).toBe(false);
    expect(app.visible("app")).toBe(false);
    expect(app.visible("ogrenciPaneli")).toBe(true);
    expect(app.g("aktifOgrenciId")).toBe("stu-ali");
    expect(app.g("aktifOgretmenUserId")).toBe(null);
    expect(app.text("ogrenciAdi")).toBe("Hoş geldin, Ali Yılmaz!");
    expect(app.text("ogrenciSinif")).toBe("3. sınıf");
    expect(app.text("ogrenciSeviye")).toBe("Elif Ba");
    // ogrenciTab("cetele") → applyWeekDateRestrictions sets the week's Monday
    expect(app.byId("aktiviteTarihi").value).toBe("2026-11-23");
    expect(app.byId("aktiviteTarihi").max).toBe("2026-11-29");
    expect(app.visible("ogrCeteleKart")).toBe(true);
    expect(app.text("studentCurrentPageLabel")).toBe("⚡ Çetele Gir");
  });

  it("rejects a teacher account on the student login", async () => {
    app = await loadApp({ seed: baseSeed() });
    await loginViaForm(app, { type: "ogrenci", email: TEACHER.email, password: TEACHER.password });
    expect(app.text("message")).toContain("Bu hesap öğretmen hesabına ait veya öğrenci kaydı bulunamadı.");
    expect(app.visible("ogrenciPaneli")).toBe(false);
  });

  it("rejects a user without a students row", async () => {
    app = await loadApp({ seed: baseSeed() });
    await loginViaForm(app, { type: "ogrenci", email: ORPHAN_USER.email, password: ORPHAN_USER.password });
    expect(app.text("message")).toContain("öğrenci kaydı bulunamadı");
  });
});

describe("logout", () => {
  it("resets teacher state and returns to the login screen", async () => {
    app = await teacherApp();
    await app.call("logout");
    expect(app.visible("login")).toBe(true);
    expect(app.visible("app")).toBe(false);
    expect(app.g("aktifOgretmenUserId")).toBe(null);
    expect(app.g("tumOgrenciListesi")).toEqual([]);
    expect(app.g("seciliSinifId")).toBe("ALL");
    expect(app.text("headerNotifCount")).toBe("0");
    expect(app.text("message")).toBe("");
  });

  it("resets student state", async () => {
    app = await studentApp();
    await app.call("logout");
    expect(app.visible("ogrenciPaneli")).toBe(false);
    expect(app.visible("login")).toBe(true);
    expect(app.g("aktifOgrenciId")).toBe(null);
  });
});

describe("session restore on page load (DOMContentLoaded)", () => {
  it("restores a teacher session", async () => {
    const seed = baseSeed({ session: { user: { id: TEACHER.id } } });
    app = await loadApp({ seed });
    expect(app.visible("app")).toBe(true);
    expect(app.visible("login")).toBe(false);
    expect(app.g("aktifOgretmenUserId")).toBe(TEACHER.id);
  });

  it("restores a student session", async () => {
    const seed = baseSeed({ session: { user: { id: STUDENT_USER.id } } });
    app = await loadApp({ seed });
    expect(app.visible("ogrenciPaneli")).toBe(true);
    expect(app.text("ogrenciAdi")).toBe("Hoş geldin, Ali Yılmaz!");
  });

  it("signs out a session without any role and shows a message", async () => {
    const seed = baseSeed({ session: { user: { id: ORPHAN_USER.id } } });
    app = await loadApp({ seed });
    expect(app.visible("login")).toBe(true);
    expect(app.text("message")).toBe("Bu hesaba bir rol tanımlanmamış. Lütfen öğretmeninizle iletişime geçin.");
    expect(app.fake.state.calls.some(c => c.op === "signOut")).toBe(true);
  });

  it("shows the login screen without a session", async () => {
    app = await loadApp({ seed: baseSeed() });
    expect(app.visible("login")).toBe(true);
    expect(app.visible("app")).toBe(false);
  });
});
