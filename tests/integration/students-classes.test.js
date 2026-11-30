import { describe, it, expect, afterEach } from "vitest";
import { teacherApp, appErrors, baseSeed, MAIN_TEACHER, TEACHER } from "../helpers/fixtures.js";

let app;
afterEach(() => {
  if (app) expect(appErrors(app)).toEqual([]);
  app?.close();
  app = null;
});

const options = id => Array.from(app.byId(id).options).map(o => o.textContent);

describe("student list", () => {
  it("renders a mini card per student and fills all student dropdowns", async () => {
    app = await teacherApp();
    const cards = app.$$(".student-mini-card");
    expect(cards.map(c => c.dataset.name)).toEqual(["Ali Yılmaz", "Ayşe Kaya"]);
    for (const id of ["noteStudent", "targetStudent", "homeworkStudent", "dailyReportStudent", "archiveReportStudent"]) {
      expect(options(id), id).toEqual(["Ali Yılmaz (3. sınıf · Elif Ba)", "Ayşe Kaya (4. sınıf · Kur'an)"]);
    }
  });

  it("filterStudentsList filters cards by name (case-insensitive)", async () => {
    app = await teacherApp();
    app.set("studentSearchInput", "AYŞE".toLocaleLowerCase("tr"));
    app.call("filterStudentsList");
    const visible = app.$$(".student-mini-card").filter(c => c.style.display !== "none").map(c => c.dataset.name);
    expect(visible).toEqual(["Ayşe Kaya"]);
    app.set("studentSearchInput", "");
    app.call("filterStudentsList");
    expect(app.$$(".student-mini-card").filter(c => c.style.display !== "none").length).toBe(2);
  });

  it("shows an empty message when there are no students", async () => {
    app = await teacherApp({ seed: baseSeed({ tables: { students: [] } }) });
    expect(app.text("students")).toBe("Seçili sınıf veya filtrede öğrenci bulunamadı.");
  });

  it("clicking a card opens the student detail panel", async () => {
    app = await teacherApp();
    app.$$(".student-mini-card")[0].click();
    await app.flush();
    expect(app.g("seciliOgrenciKartId")).toBe("stu-ali");
    expect(app.byId("studentMiniDetailPanel")).toBeTruthy();
    expect(app.byId("studentMiniDetailPanel").textContent).toContain("Ali Yılmaz");
  });
});

describe("addStudent", () => {
  const fill = (name, email, pass, grade = "5", level = null) => {
    app.set("studentName", name);
    app.set("studentEmail", email);
    app.set("studentPassword", pass);
    app.set("grade", grade);
    if (level) app.set("level", level);
  };

  it("validates required fields", async () => {
    app = await teacherApp();
    fill("", "", "");
    await app.call("addStudent");
    expect(app.text("addMessage")).toBe("Lütfen ad soyad, e-posta ve şifre girin.");
  });

  it("creates auth user + profile + student row, clears the form and reloads the list", async () => {
    app = await teacherApp();
    const level = app.byId("level").options[0].value;
    fill("Mehmet Can", "mehmet@test.local", "mehmet123", "5", level);
    await app.call("addStudent");
    await app.flush();

    expect(app.text("addMessage")).toBe("✅ Öğrenci başarıyla eklendi!");
    const newUser = app.fake.state.users.find(u => u.email === "mehmet@test.local");
    expect(newUser).toBeTruthy();
    expect(app.fake.rows("profiles").find(p => p.id === newUser.id)).toMatchObject({ full_name: "Mehmet Can", role: "student" });
    expect(app.fake.rows("students").find(s => s.user_id === newUser.id)).toMatchObject({ full_name: "Mehmet Can", grade: 5, quran_level: level });
    expect(app.byId("studentName").value).toBe("");
    expect(app.byId("studentEmail").value).toBe("");
    expect(app.byId("studentPassword").value).toBe("");
    expect(app.$$(".student-mini-card").map(c => c.dataset.name)).toContain("Mehmet Can");
    // the teacher's own session is untouched (separate temp client)
    expect(app.g("aktifOgretmenUserId")).toBe(TEACHER.id);
  });

  it("shows the signUp error (e.g. duplicate e-mail)", async () => {
    app = await teacherApp();
    fill("Kopya", "ali@test.local", "abc12345");
    await app.call("addStudent");
    expect(app.text("addMessage")).toBe("Kullanıcı oluşturulamadı: User already registered");
  });

  it("shows the DB error when the students insert fails", async () => {
    app = await teacherApp();
    app.fake.failNext("students", "permission denied", "insert");
    fill("Hata", "hata@test.local", "hata1234");
    await app.call("addStudent");
    expect(app.text("addMessage")).toBe("Öğrenci kaydı hatası: permission denied");
  });

  it("assigns the new student to the checked classes and the active class", async () => {
    const seed = baseSeed({ tables: { teacher_classes: [
      { id: "c1", teacher_id: TEACHER.id, name: "Hafızlık", created_at: "2026-01-01" },
      { id: "c2", teacher_id: TEACHER.id, name: "Elif-Ba", created_at: "2026-01-02" }
    ] } });
    app = await teacherApp({ seed });
    app.setVar("seciliSinifId", "c2");
    app.call("populateClassSelectors");
    app.$$(".new-student-class-cb").find(cb => cb.value === "c1").checked = true;
    fill("Zeynep", "zeynep@test.local", "zeynep123");
    await app.call("addStudent");
    await app.flush();
    const sid = app.fake.rows("students").find(s => s.full_name === "Zeynep").id;
    const memberships = app.fake.rows("class_students").filter(r => r.student_id === sid).map(r => r.class_id).sort();
    expect(memberships).toEqual(["c1", "c2"]);
  });
});

describe("deleteStudent / resetStudentPassword", () => {
  it("deletes after confirmation and reloads", async () => {
    app = await teacherApp();
    await app.call("deleteStudent", "stu-ali", "Ali Yılmaz");
    await app.flush();
    expect(app.log.confirms.at(-1)).toBe("Ali Yılmaz adlı öğrenciyi kalıcı olarak silmek istediğine emin misin?");
    expect(app.fake.rows("students").map(s => s.id)).toEqual(["stu-ayse"]);
    expect(app.$$(".student-mini-card").map(c => c.dataset.name)).toEqual(["Ayşe Kaya"]);
  });

  it("does nothing when the confirmation is cancelled", async () => {
    app = await teacherApp({ confirm: false });
    await app.call("deleteStudent", "stu-ali", "Ali Yılmaz");
    expect(app.fake.rows("students").length).toBe(2);
  });

  it("alerts when the delete fails", async () => {
    app = await teacherApp();
    app.fake.failNext("students", "FK violation", "delete");
    await app.call("deleteStudent", "stu-ali", "Ali Yılmaz");
    expect(app.log.alerts).toContain("Silinemedi: FK violation");
  });

  it("resets a password through the RPC", async () => {
    app = await teacherApp({ prompt: "yeniSifre1" });
    await app.call("resetStudentPassword", "stu-ali", "Ali Yılmaz");
    expect(app.fake.state.calls.find(c => c.type === "rpc")).toEqual({
      type: "rpc", fn: "teacher_reset_student_password", args: { target_student_id: "stu-ali", new_password: "yeniSifre1" }
    });
    expect(app.log.alerts).toContain("✅ Ali Yılmaz için şifre başarıyla güncellendi!");
  });

  it("rejects passwords shorter than 6 characters", async () => {
    app = await teacherApp({ prompt: "123" });
    await app.call("resetStudentPassword", "stu-ali", "Ali Yılmaz");
    expect(app.log.alerts).toContain("Şifre en az 6 karakter olmalıdır.");
    expect(app.fake.state.calls.some(c => c.type === "rpc")).toBe(false);
  });

  it("does nothing when the prompt is cancelled and reports RPC errors", async () => {
    app = await teacherApp({ prompt: null });
    await app.call("resetStudentPassword", "stu-ali", "Ali Yılmaz");
    expect(app.fake.state.calls.some(c => c.type === "rpc")).toBe(false);
    app.close();
    app = await teacherApp({ prompt: "yeniSifre1" });
    app.fake.failNext("rpc:teacher_reset_student_password", "not allowed", "rpc");
    await app.call("resetStudentPassword", "stu-ali", "Ali Yılmaz");
    expect(app.log.alerts).toContain("Şifre güncellenemedi: not allowed");
  });
});

describe("addTeacher (main teacher only)", () => {
  const fill = () => {
    app.set("teacherName", "Yeni Hoca");
    app.set("teacherEmail", "hoca@test.local");
    app.set("teacherPassword", "hoca12345");
  };

  it("is refused for a normal teacher", async () => {
    app = await teacherApp();
    fill();
    await app.call("addTeacher");
    expect(app.text("teacherAddMessage")).toBe("Bu işlem yalnızca ana öğretmen hesabı ile yapılabilir.");
  });

  it("creates the account with role=teacher for the main teacher", async () => {
    app = await teacherApp({ user: MAIN_TEACHER });
    fill();
    await app.call("addTeacher");
    const u = app.fake.state.users.find(x => x.email === "hoca@test.local");
    expect(app.fake.rows("profiles").find(p => p.id === u.id)).toMatchObject({ full_name: "Yeni Hoca", role: "teacher" });
    expect(app.text("teacherAddMessage")).toBe("✅ Yeni öğretmen hesabı oluşturuldu!");
    expect(app.byId("teacherEmail").value).toBe("");
  });

  it("warns when the profile role cannot be stored", async () => {
    app = await teacherApp({ user: MAIN_TEACHER });
    app.fake.failNext("profiles", "RLS", "upsert");
    fill();
    await app.call("addTeacher");
    expect(app.text("teacherAddMessage")).toContain("⚠️ Hesap açıldı ama öğretmen rolü kaydedilemedi: RLS");
  });

  it("validates required fields", async () => {
    app = await teacherApp({ user: MAIN_TEACHER });
    await app.call("addTeacher");
    expect(app.text("teacherAddMessage")).toBe("Lütfen ad soyad, e-posta ve şifre girin.");
  });
});

describe("teacher classes", () => {
  it("createTeacherClass validates the name", async () => {
    app = await teacherApp();
    app.set("newClassName", "  ");
    await app.call("createTeacherClass");
    expect(app.text("classManageMsg")).toBe("Lütfen bir sınıf adı girin.");
  });

  it("creates a class in DB + localStorage and makes it active", async () => {
    app = await teacherApp();
    app.set("newClassName", "Hafızlık 1");
    app.set("newClassLevel", "İleri");
    app.set("newClassDesc", "Cumartesi grubu");
    await app.call("createTeacherClass");
    await app.flush();
    const row = app.fake.rows("teacher_classes")[0];
    expect(row).toMatchObject({ teacher_id: TEACHER.id, name: "Hafızlık 1", level_label: "İleri", description: "Cumartesi grubu" });
    expect(app.g("seciliSinifId")).toBe(row.id);
    expect(app.text("classManageMsg")).toBe('✅ "Hafızlık 1" sınıfı oluşturuldu ve aktif sınıf olarak seçildi!');
    expect(JSON.parse(app.window.localStorage.getItem("gelisim_takip_siniflar_v1_" + TEACHER.id))[0].name).toBe("Hafızlık 1");
    expect(app.byId("newClassName").value).toBe("");
    // active class has no students yet
    expect(app.text("students")).toBe("Seçili sınıf veya filtrede öğrenci bulunamadı.");
  });

  it("keeps the class locally when the DB insert fails", async () => {
    app = await teacherApp();
    app.fake.failNext("teacher_classes", "table missing", "insert");
    app.set("newClassName", "Yerel Sınıf");
    await app.call("createTeacherClass");
    expect(app.text("classManageMsg")).toBe('⚠️ "Yerel Sınıf" yerel olarak kaydedildi (Veritabanı uyarısı: table missing).');
    expect(app.g("ogretmenSiniflari").map(c => c.name)).toEqual(["Yerel Sınıf"]);
  });

  it("add/remove students via the class manager UI and filter by active class", async () => {
    const seed = baseSeed({ tables: { teacher_classes: [{ id: "c1", teacher_id: TEACHER.id, name: "Hafızlık", created_at: "2026-01-01" }] } });
    app = await teacherApp({ seed });
    await app.call("teacherTab", "siniflarim");

    // add Ali via the select + "+ Ekle" button
    app.set("addToClass_c1", "stu-ali");
    app.$$("#teacherClassesList button").find(b => b.textContent.includes("+ Ekle")).click();
    await app.flush();
    expect(app.fake.rows("class_students")).toEqual([expect.objectContaining({ class_id: "c1", student_id: "stu-ali" })]);
    expect(app.text("teacherClassesList")).toContain("1 Öğrenci");

    // switch to the class → only Ali visible
    app.set("activeTeacherClassSelect", "c1");
    await app.call("onActiveTeacherClassChange");
    await app.flush();
    expect(app.$$(".student-mini-card").map(c => c.dataset.name)).toEqual(["Ali Yılmaz"]);
    expect(app.text("activeClassSummary")).toBe('· Aktif: "Hafızlık" (1 öğrenci)');

    // remove via the "Bu Sınıftan Çıkar" button
    app.$$("#teacherClassesList button").find(b => b.textContent.includes("Bu Sınıftan Çıkar")).click();
    await app.flush();
    expect(app.fake.rows("class_students")).toEqual([]);
    expect(app.text("students")).toBe("Seçili sınıf veya filtrede öğrenci bulunamadı.");
  });

  it("merges DB memberships with local ones on login", async () => {
    const seed = baseSeed({ tables: {
      teacher_classes: [{ id: "c1", teacher_id: TEACHER.id, name: "Hafızlık", created_at: "2026-01-01" }],
      class_students: [{ id: "m1", class_id: "c1", student_id: "stu-ayse" }]
    } });
    app = await teacherApp({ seed, localStorage: { ["gelisim_takip_sinif_uyeleri_v1_" + TEACHER.id]: { "stu-ali": ["c1"] } } });
    expect(app.g("sinifUyelikHaritasi")).toEqual({ "stu-ali": ["c1"], "stu-ayse": ["c1"] });
    expect(options("activeTeacherClassSelect")).toEqual(["📚 Tüm Sınıflarım (2)", "🏫 Hafızlık (2 öğrenci)"]);
  });

  it("deleteTeacherClass removes class + memberships after confirm", async () => {
    const seed = baseSeed({ tables: {
      teacher_classes: [{ id: "c1", teacher_id: TEACHER.id, name: "Hafızlık", created_at: "2026-01-01" }],
      class_students: [{ id: "m1", class_id: "c1", student_id: "stu-ali" }]
    } });
    app = await teacherApp({ seed });
    app.setVar("seciliSinifId", "c1");
    await app.call("deleteTeacherClass", "c1", "Hafızlık");
    await app.flush();
    expect(app.fake.rows("teacher_classes")).toEqual([]);
    expect(app.fake.rows("class_students")).toEqual([]);
    expect(app.g("seciliSinifId")).toBe("ALL");
    expect(app.g("sinifUyelikHaritasi")).toEqual({});
    expect(app.text("classManageMsg")).toBe('🗑️ "Hafızlık" sınıfı silindi.');
  });

  it("deleteTeacherClass keeps everything when cancelled", async () => {
    const seed = baseSeed({ tables: { teacher_classes: [{ id: "c1", teacher_id: TEACHER.id, name: "Hafızlık" }] } });
    app = await teacherApp({ seed, confirm: false });
    await app.call("deleteTeacherClass", "c1", "Hafızlık");
    expect(app.fake.rows("teacher_classes").length).toBe(1);
  });
});
