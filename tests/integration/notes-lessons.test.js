import { describe, it, expect, afterEach } from "vitest";
import { teacherApp, studentApp, appErrors, baseSeed } from "../helpers/fixtures.js";

let app;
afterEach(() => {
  if (app) expect(appErrors(app)).toEqual([]);
  app?.close();
  app = null;
});

const LESSON_KEY = "gelisim_takip_ders_katilim_v1_teacher-1"; // kullanıcıya özel önbellek anahtarı
const setFiles = (input, files) => Object.defineProperty(input, "files", { value: files, configurable: true });

describe("development notes (Gelişim Notları)", () => {
  it("validates student, title and content", async () => {
    app = await teacherApp();
    await app.call("teacherTab", "notlar");
    app.set("noteTitle", "");
    await app.call("saveNote");
    expect(app.text("noteMessage")).toBe("Lütfen öğrenci, başlık ve not içeriği girin.");
  });

  it("saves a note with points, resets the form and lists it", async () => {
    app = await teacherApp();
    await app.call("teacherTab", "notlar");
    app.set("noteStudent", "stu-ali");
    app.set("noteTitle", "Tecvid");
    app.set("noteContent", "Medleri güzel uyguladı");
    app.set("notePoints", "3");
    await app.call("saveNote");
    expect(app.fake.rows("memory_records")).toEqual([expect.objectContaining({
      student_id: "stu-ali", title: "Tecvid", content: "Medleri güzel uyguladı", points: 3
    })]);
    expect(app.text("noteMessage")).toBe("✅ Gelişim notu ve puan kaydedildi!");
    expect(app.byId("notePoints").value).toBe("1");
    expect(app.text("teacherNotesList")).toContain("Ali Yılmaz — Tecvid (+3 puan)");
    expect(app.text("toastBanner")).toBe("🔔 Yeni Gelişim Notu: Tecvid (+3 puan)");
  });

  it("shows the DB error", async () => {
    app = await teacherApp();
    app.set("noteStudent", "stu-ali");
    app.set("noteTitle", "x");
    app.set("noteContent", "y");
    app.fake.failNext("memory_records", "denied", "insert");
    await app.call("saveNote");
    expect(app.text("noteMessage")).toBe("Not kaydedilemedi: denied");
  });

  it("deletes a note via its button after confirm", async () => {
    app = await teacherApp({ seed: baseSeed({ tables: { memory_records: [
      { id: "n1", student_id: "stu-ali", title: "Not", content: "İçerik", points: 2, created_at: "2026-11-24T08:00:00Z" }
    ] } }) });
    await app.call("teacherTab", "notlar");
    app.$$("#teacherNotesList button")[0].click();
    await app.flush();
    expect(app.fake.rows("memory_records")).toEqual([]);
    expect(app.text("teacherNotesList")).toBe("Seçili kapsamda henüz gelişim notu yok.");
  });

  it("students see only their own notes, newest first", async () => {
    app = await studentApp({ seed: baseSeed({ tables: { memory_records: [
      { id: "n1", student_id: "stu-ali", title: "Eski not", content: "a", points: 1, created_at: "2026-11-01T08:00:00Z" },
      { id: "n2", student_id: "stu-ali", title: "Yeni not", content: "b", points: 2, created_at: "2026-11-20T08:00:00Z" },
      { id: "n3", student_id: "stu-ayse", title: "Başkasının notu", content: "c", points: 5, created_at: "2026-11-21T08:00:00Z" }
    ] } }) });
    app.call("ogrenciTab", "not");
    await app.flush();
    const titles = app.$$("#ogrenciNotlar strong").map(s => s.textContent);
    expect(titles).toEqual(["📝 Yeni not", "📝 Eski not"]);
  });

  it("students without notes see a placeholder", async () => {
    app = await studentApp();
    expect(app.text("ogrenciNotlar")).toBe("Henüz gelişim notu bulunmuyor.");
  });
});

describe("lesson sessions & attendance (Ders & Katılım)", () => {
  async function open() {
    app = await teacherApp();
    await app.call("teacherTab", "derskatilim");
    await app.flush();
  }

  it("renders one attendance selector per student, default 'Katıldı'", async () => {
    await open();
    expect(app.byId("att_stu-ali").value).toBe("Katıldı");
    expect(app.byId("att_stu-ayse").value).toBe("Katıldı");
    expect(app.text("teacherLessonSessionsTable")).toBe("Henüz ders oturumu eklenmedi.");
  });

  it("validates title and topic", async () => {
    await open();
    await app.call("saveLessonSession");
    expect(app.text("lessonSessionMsg")).toBe("Lütfen ders/ünite adını ve derste ne işlendiğini yazın.");
  });

  it("creates a session with attendance in DB + localStorage and shows it in the table", async () => {
    await open();
    app.set("lessonSessionTitle", "Elif Ba 3. ders");
    app.set("lessonSessionTopic", "Harekeler");
    app.set("att_stu-ayse", "Geç Geldi");
    await app.call("saveLessonSession");
    await app.flush();
    const row = app.fake.rows("lesson_sessions")[0];
    expect(row).toMatchObject({
      lesson_date: "2026-11-25", title: "Elif Ba 3. ders", topic_covered: "Harekeler", class_id: "cls-5a",
      attendance: { "stu-ali": "Katıldı", "stu-ayse": "Geç Geldi" }
    });
    expect(JSON.parse(app.window.localStorage.getItem(LESSON_KEY))[0].id).toBe(row.id);
    expect(app.text("lessonSessionMsg")).toBe(""); // form reset clears the success message
    const table = app.text("teacherLessonSessionsTable");
    expect(table).toContain("25.11.2026");
    expect(table).toContain("Elif Ba 3. ders");
    expect(table).toContain("🕒 Geç Geldi");
  });

  it("keeps the session locally and warns when the DB fails", async () => {
    await open();
    app.set("lessonSessionTitle", "Ders");
    app.set("lessonSessionTopic", "Konu");
    app.fake.failNext("lesson_sessions", "permission denied", "insert");
    await app.call("saveLessonSession");
    expect(app.text("lessonSessionMsg")).toBe("⚠️ Veritabanı hatası (yerel kaydedildi): permission denied");
    expect(JSON.parse(app.window.localStorage.getItem(LESSON_KEY)).length).toBe(1);
  });

  it("keeps the lesson locally but reports a missing lesson_sessions table", async () => {
    await open();
    app.set("lessonSessionTitle", "Ders");
    app.set("lessonSessionTopic", "Konu");
    app.fake.failNext("lesson_sessions", 'relation "lesson_sessions" does not exist', "insert");
    await app.call("saveLessonSession");
    expect(app.text("lessonSessionMsg")).toBe('⚠️ Veritabanı hatası (yerel kaydedildi): relation "lesson_sessions" does not exist');
    expect(JSON.parse(app.window.localStorage.getItem(LESSON_KEY)).length).toBe(1);
  });

  it("saving again after a failed insert retries the same lesson instead of adding a copy", async () => {
    await open();
    app.set("lessonSessionTitle", "Ders");
    app.set("lessonSessionTopic", "Konu");
    app.fake.failNext("lesson_sessions", "permission denied", "insert");
    await app.call("saveLessonSession");
    const firstId = JSON.parse(app.window.localStorage.getItem(LESSON_KEY))[0].id;
    expect(app.byId("editingLessonSessionId").value).toBe(firstId);

    // fails again: still one local record
    app.fake.failNext("lesson_sessions", "permission denied", "insert");
    await app.call("saveLessonSession");
    expect(JSON.parse(app.window.localStorage.getItem(LESSON_KEY)).map(x => x.id)).toEqual([firstId]);

    // succeeds: inserted with the same id, form is reset, still no copy
    await app.call("saveLessonSession");
    expect(app.fake.rows("lesson_sessions").map(r => r.id)).toEqual([firstId]);
    expect(JSON.parse(app.window.localStorage.getItem(LESSON_KEY)).map(x => x.id)).toEqual([firstId]);
    expect(app.byId("editingLessonSessionId").value).toBe("");
    expect(app.byId("editingLessonSessionId").dataset.unsavedNew).toBeUndefined();
  });

  it("edit loads the session into the form and saving updates it", async () => {
    app = await teacherApp({ seed: baseSeed({ tables: { lesson_sessions: [
      { id: "l1", class_id: "cls-5a", lesson_date: "2026-11-20", title: "Eski başlık", topic_covered: "Konu", attendance: { "stu-ali": "Katılmadı" }, created_at: "2026-11-20T10:00:00Z" }
    ] } }) });
    await app.call("teacherTab", "derskatilim");
    app.$$("#teacherLessonSessionsTable button").find(b => b.textContent.includes("Düzenle")).click();
    await app.flush();
    expect(app.byId("editingLessonSessionId").value).toBe("l1");
    expect(app.byId("lessonSessionTitle").value).toBe("Eski başlık");
    expect(app.byId("att_stu-ali").value).toBe("Katılmadı");
    expect(app.text("lessonSessionMsg")).toBe("✏️ Kayıt düzenleme modunda.");

    app.set("lessonSessionTitle", "Yeni başlık");
    app.set("att_stu-ali", "İzinli");
    await app.call("saveLessonSession");
    expect(app.fake.rows("lesson_sessions")).toEqual([expect.objectContaining({
      id: "l1", title: "Yeni başlık", attendance: { "stu-ali": "İzinli", "stu-ayse": "Katıldı" }
    })]);
  });

  it("delete removes from DB and localStorage", async () => {
    app = await teacherApp({ seed: baseSeed({ tables: { lesson_sessions: [
      { id: "l1", class_id: "cls-5a", lesson_date: "2026-11-20", title: "Ders", topic_covered: "Konu", attendance: {} }
    ] } }) });
    await app.call("teacherTab", "derskatilim");
    await app.call("deleteLessonSession", "l1");
    expect(app.fake.rows("lesson_sessions")).toEqual([]);
    expect(JSON.parse(app.window.localStorage.getItem(LESSON_KEY))).toEqual([]);
    expect(app.text("lessonSessionMsg")).toBe("🗑️ Ders kaydı silindi.");
  });

  it("merges DB sessions with unsynced local sessions, newest date first", async () => {
    app = await teacherApp({
      seed: baseSeed({ tables: { lesson_sessions: [
        { id: "l1", class_id: "cls-5a", lesson_date: "2026-11-10", title: "DB dersi", topic_covered: "a", attendance: {} }
      ] } }),
      localStorage: { [LESSON_KEY]: [
        { id: "l2", class_id: "cls-5a", lesson_date: "2026-11-18", title: "Yerel ders", topic_covered: "b", attendance: {}, _yerel: true },
        // sunucuya yazılmış ama artık dönmeyen (silinmiş / yetkisi kaldırılmış) kayıt önbellekten geri gelmez
        { id: "l3", class_id: "cls-5a", lesson_date: "2026-11-19", title: "Eski önbellek", topic_covered: "c", attendance: {} },
        // yetkisi olmayan sınıfa ait yerel kayıt da gösterilmez
        { id: "l4", class_id: "c-6b", lesson_date: "2026-11-20", title: "6-B", topic_covered: "d", attendance: {}, _yerel: true }
      ] }
    });
    const list = await app.call("fetchLessonSessions");
    expect(list.map(s => s.id)).toEqual(["l2", "l1"]);
  });

  it("students see their attendance summary", async () => {
    app = await studentApp({ seed: baseSeed({ tables: { lesson_sessions: [
      { id: "l1", class_id: "cls-5a", lesson_date: "2026-11-10", title: "D1", topic_covered: "a", attendance: { "stu-ali": "Katıldı" } },
      { id: "l2", class_id: "cls-5a", lesson_date: "2026-11-12", title: "D2", topic_covered: "b", attendance: { "stu-ali": "Geç Geldi" } },
      { id: "l3", class_id: "cls-5a", lesson_date: "2026-11-14", title: "D3", topic_covered: "c", attendance: { "stu-ali": "Katılmadı" } },
      { id: "l4", class_id: "cls-5a", lesson_date: "2026-11-16", title: "D4", topic_covered: "d", attendance: { "stu-ayse": "Katıldı" } }
    ] } }) });
    app.call("ogrenciTab", "derskatilim");
    await app.flush();
    const t = app.text("studentLessonSessionsTable");
    expect(t).toContain("✓ Katıldı: 1");
    expect(t).toContain("🕒 Geç: 1");
    expect(t).toContain("📄 İzinli: 0");
    expect(t).toContain("✕ Katılmadı: 1");
  });
});

describe("lesson materials (Ders Notları)", () => {
  it("requires a title", async () => {
    app = await teacherApp();
    await app.call("teacherTab", "dersnotlari");
    await app.call("dersNotuEkle");
    expect(app.log.alerts).toEqual(["Lütfen ders notu başlığı girin."]);
  });

  it("uploads files + recorded audio, stores the date tag and groups by topic", async () => {
    app = await teacherApp();
    await app.call("teacherTab", "dersnotlari");
    // record a voice note with the (stubbed) MediaRecorder
    await app.call("dersSesiKaydet");
    expect(app.text("toastBanner")).toBe("🎙️ Ders notu ses kaydı başladı.");
    app.call("dersSesiDurdur");
    await app.flush();
    expect(app.text("toastBanner")).toBe("🎙️ Ders notu ses kaydı hazır.");

    app.set("dersNotuBaslik", "Tecvid Kuralları");
    app.set("dersNotuAciklama", "İdğam konusu");
    app.set("dersNotuTarih", "2026-11-22");
    setFiles(app.byId("dersNotuDosya"), [new app.window.File(["p"], "idgam.pdf", { type: "application/pdf" })]);
    await app.call("dersNotuEkle");
    await app.flush();

    const uploads = app.fake.state.calls.filter(c => c.type === "storage" && c.op === "upload");
    expect(uploads.length).toBe(2);
    expect(uploads[0].path).toMatch(/^c\/cls-5a\/ders_notlari\/\d+_[a-z0-9]+_idgam\.pdf$/);
    expect(uploads[1].path).toMatch(/^c\/cls-5a\/ders_notlari\/\d+_[a-z0-9]+_ders_ses_notu\.webm$/);
    const row = app.fake.rows("lesson_materials")[0];
    expect(row.title).toBe("Tecvid Kuralları");
    expect(row.class_id).toBe("cls-5a"); // tek yetkili sınıf otomatik seçili
    expect(row.file_name).toBe("idgam.pdf");
    expect(row.description.startsWith("[Tarih: 2026-11-22] İdğam konusu\n[[DERS_DOSYALAR:")).toBe(true);
    expect(app.log.alerts).toContain("✅ Ders notu yüklendi!");
    const list = app.text("dersNotlariListesi");
    expect(list).toContain("Tecvid Kuralları");
    expect(list).toContain("1 kayıt");
  });

  it("removes uploads when saving fails", async () => {
    app = await teacherApp();
    app.set("dersNotuBaslik", "X");
    setFiles(app.byId("dersNotuDosya"), [new app.window.File(["p"], "a.pdf", { type: "application/pdf" })]);
    app.fake.failNext("lesson_materials", "denied", "insert");
    await app.call("dersNotuEkle");
    expect(app.log.alerts).toContain("Ders notu kaydedilemedi: denied");
    expect(app.fake.state.storage).toEqual({});
  });

  it("deleteLessonMaterial removes it after confirm", async () => {
    app = await teacherApp({ seed: baseSeed({ tables: { lesson_materials: [
      { id: "m1", class_id: "cls-5a", title: "Konu", description: "[Tarih: 2026-11-20] a", created_at: "2026-11-20T10:00:00Z" }
    ] } }) });
    await app.call("deleteLessonMaterial", "m1");
    expect(app.fake.rows("lesson_materials")).toEqual([]);
  });

  it("students see the materials list", async () => {
    app = await studentApp({ seed: baseSeed({ tables: { lesson_materials: [
      { id: "m1", class_id: "cls-5a", title: "Elif Ba", description: "[Tarih: 2026-11-20] Harfler", created_at: "2026-11-20T10:00:00Z" }
    ] } }) });
    app.call("ogrenciTab", "dersnotlari");
    await app.flush();
    expect(app.text("ogrenciDersNotlari")).toContain("Elif Ba");
  });

  it("students without materials see a placeholder", async () => {
    app = await studentApp();
    expect(app.text("ogrenciDersNotlari")).toBe("Henüz ders notu yüklenmemiş.");
  });
});
