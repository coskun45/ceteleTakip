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
      expect(options(id), id).toEqual(["Ali Yılmaz (5-A · Elif Ba)", "Ayşe Kaya (5-A · Kur'an)"]);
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
    const newRow = app.fake.rows("students").find(s => s.user_id === newUser.id);
    expect(newRow).toMatchObject({ full_name: "Mehmet Can", grade: 5, quran_level: level });
    // Kayıt sunucu tarafındaki RPC ile yapılır ve öğretmenin tek yetkili sınıfına eklenir.
    expect(app.fake.state.calls.find(c => c.type === "rpc" && c.fn === "teacher_register_student").args)
      .toMatchObject({ p_user_id: newUser.id, p_full_name: "Mehmet Can", p_grade: 5, p_class_ids: ["cls-5a"] });
    expect(app.fake.rows("class_students").filter(r => r.student_id === newRow.id).map(r => r.class_id)).toEqual(["cls-5a"]);
    expect(app.fake.state.calls.find(c => c.type === "auth" && c.op === "signUp").metadata).toEqual({ role: "student", full_name: "Mehmet Can" });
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

  it("shows the DB error when the registration RPC fails", async () => {
    app = await teacherApp();
    app.fake.failNext("rpc:teacher_register_student", "permission denied", "rpc");
    fill("Hata", "hata@test.local", "hata1234");
    await app.call("addStudent");
    expect(app.text("addMessage")).toBe("Öğrenci kaydı hatası: permission denied");
  });

  const twoClassSeed = () => baseSeed({ tables: {
    teacher_classes: [
      { id: "c1", teacher_id: MAIN_TEACHER.id, name: "Hafızlık", created_at: "2026-01-01" },
      { id: "c2", teacher_id: MAIN_TEACHER.id, name: "Elif-Ba", created_at: "2026-01-02" },
      { id: "c3", teacher_id: MAIN_TEACHER.id, name: "Başka Sınıf", created_at: "2026-01-03" }
    ],
    class_students: [{ id: "m1", class_id: "c1", student_id: "stu-ali" }, { id: "m2", class_id: "c2", student_id: "stu-ayse" }],
    teacher_class_access: [{ teacher_id: TEACHER.id, class_id: "c1" }, { teacher_id: TEACHER.id, class_id: "c2" }]
  } });

  it("offers only the teacher's own classes and assigns the new student to the chosen one", async () => {
    app = await teacherApp({ seed: twoClassSeed() });
    app.setVar("seciliSinifId", "c2");
    app.call("populateClassSelectors");
    const radios = app.$$(".new-student-class-cb");
    expect(radios.map(r => r.value)).toEqual(["c1", "c2"]); // c3'e yetkisi yok
    expect(radios.every(r => r.type === "radio")).toBe(true); // öğrenci tek sınıfta
    expect(radios.find(r => r.checked).value).toBe("c2"); // aktif sınıf varsayılan
    radios.find(r => r.value === "c1").checked = true;
    fill("Zeynep", "zeynep@test.local", "zeynep123");
    await app.call("addStudent");
    await app.flush();
    const sid = app.fake.rows("students").find(s => s.full_name === "Zeynep").id;
    expect(app.fake.rows("class_students").filter(r => r.student_id === sid).map(r => r.class_id)).toEqual(["c1"]);
  });

  it("a teacher must pick a class (no account is created otherwise)", async () => {
    app = await teacherApp({ seed: twoClassSeed() });
    app.setVar("seciliSinifId", "ALL");
    app.call("populateClassSelectors");
    expect(app.$$(".new-student-class-cb").some(r => r.checked)).toBe(false);
    fill("Zeynep", "zeynep@test.local", "zeynep123");
    await app.call("addStudent");
    expect(app.text("addMessage")).toBe("Lütfen öğrencinin ekleneceği sınıfı seçin.");
    expect(app.fake.state.users.some(u => u.email === "zeynep@test.local")).toBe(false);
  });

  it("the admin may add a student without a class", async () => {
    app = await teacherApp({ user: MAIN_TEACHER });
    app.setVar("seciliSinifId", "ALL");
    app.call("populateClassSelectors");
    expect(app.$$(".new-student-class-cb").find(r => r.checked).value).toBe("");
    fill("Sınıfsız", "sinifsiz@test.local", "sinifsiz1");
    await app.call("addStudent");
    expect(app.text("addMessage")).toBe("✅ Öğrenci başarıyla eklendi!");
    expect(app.fake.state.calls.find(c => c.type === "rpc" && c.fn === "teacher_register_student").args.p_class_ids).toEqual([]);
  });
});

describe("deleteStudent / resetStudentPassword", () => {
  it("is refused for a normal teacher (deleting is admin-only)", async () => {
    app = await teacherApp();
    await app.call("deleteStudent", "stu-ali", "Ali Yılmaz");
    expect(app.log.alerts).toContain("Öğrenciyi silmek yalnızca yöneticiye açıktır. Öğrenciyi sınıfınızdan çıkarabilirsiniz.");
    expect(app.fake.state.calls.some(c => c.type === "rpc" && c.fn === "teacher_delete_student")).toBe(false);
    expect(app.fake.rows("students").length).toBe(2);
  });

  it("deletes after confirmation and reloads (admin, via RPC)", async () => {
    app = await teacherApp({ user: MAIN_TEACHER });
    await app.call("deleteStudent", "stu-ali", "Ali Yılmaz");
    await app.flush();
    expect(app.log.confirms.at(-1)).toBe("Ali Yılmaz adlı öğrenciyi kalıcı olarak silmek istediğine emin misin?");
    expect(app.fake.rows("students").map(s => s.id)).toEqual(["stu-ayse"]);
    expect(app.$$(".student-mini-card").map(c => c.dataset.name)).toEqual(["Ayşe Kaya"]);
  });

  it("does nothing when the confirmation is cancelled", async () => {
    app = await teacherApp({ user: MAIN_TEACHER, confirm: false });
    await app.call("deleteStudent", "stu-ali", "Ali Yılmaz");
    expect(app.fake.rows("students").length).toBe(2);
  });

  it("alerts when the delete fails", async () => {
    app = await teacherApp({ user: MAIN_TEACHER });
    app.fake.failNext("rpc:teacher_delete_student", "FK violation", "rpc");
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

describe("addTeacher (admin only)", () => {
  const fill = () => {
    app.set("teacherName", "Yeni Hoca");
    app.set("teacherEmail", "hoca@test.local");
    app.set("teacherPassword", "hoca12345");
  };

  it("is refused for a normal teacher", async () => {
    app = await teacherApp();
    fill();
    await app.call("addTeacher");
    expect(app.text("teacherAddMessage")).toBe("Bu işlem yalnızca yönetici hesabı ile yapılabilir.");
    expect(app.fake.state.calls.some(c => c.type === "auth" && c.op === "signUp")).toBe(false);
  });

  it("creates the account with role=teacher and without classes (no data access yet)", async () => {
    app = await teacherApp({ user: MAIN_TEACHER });
    await app.call("teacherTab", "ogretmenekle");
    fill();
    await app.call("addTeacher");
    const u = app.fake.state.users.find(x => x.email === "hoca@test.local");
    expect(app.fake.rows("profiles").find(p => p.id === u.id)).toMatchObject({ full_name: "Yeni Hoca", role: "teacher" });
    expect(app.fake.state.calls.find(c => c.type === "auth" && c.op === "signUp").metadata).toEqual({ role: "teacher", full_name: "Yeni Hoca" });
    expect(app.fake.rows("teacher_class_access").filter(a => a.teacher_id === u.id)).toEqual([]);
    expect(app.text("teacherAddMessage")).toBe("✅ Yeni öğretmen oluşturuldu. Sınıf atanmadığı için öğrenci verilerini göremez; aşağıdan sınıf atayabilirsiniz.");
    expect(app.byId("teacherEmail").value).toBe("");
    expect(app.text("teacherManageList")).toContain("Yeni Hoca");
  });

  it("assigns the selected classes to the new teacher", async () => {
    app = await teacherApp({ user: MAIN_TEACHER, seed: baseSeed({ tables: { teacher_classes: [
      { id: "c1", teacher_id: MAIN_TEACHER.id, name: "5-A", created_at: "2026-01-01" },
      { id: "c2", teacher_id: MAIN_TEACHER.id, name: "7-A", created_at: "2026-01-02" },
      { id: "c3", teacher_id: MAIN_TEACHER.id, name: "6-B", created_at: "2026-01-03" }
    ] } }) });
    await app.call("teacherTab", "ogretmenekle");
    const cbs = app.$$("#teacherClassAssign .teacher-class-cb");
    expect(cbs.map(c => c.value)).toEqual(["c1", "c2", "c3"]);
    cbs.filter(c => c.value !== "c3").forEach(c => { c.checked = true; });
    fill();
    await app.call("addTeacher");
    const u = app.fake.state.users.find(x => x.email === "hoca@test.local");
    expect(app.fake.rows("teacher_class_access").filter(a => a.teacher_id === u.id).map(a => a.class_id)).toEqual(["c1", "c2"]);
    expect(app.text("teacherAddMessage")).toBe("✅ Yeni öğretmen oluşturuldu ve 2 sınıfa yetkilendirildi.");
  });

  it("warns when the profile role cannot be stored", async () => {
    app = await teacherApp({ user: MAIN_TEACHER });
    app.fake.failNext("rpc:admin_upsert_teacher_profile", "RLS", "rpc");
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

describe("teacher classes (created and deleted by the admin only)", () => {
  it("a normal teacher cannot create a class and does not see the form", async () => {
    app = await teacherApp();
    await app.call("teacherTab", "siniflarim");
    expect(app.byId("newClassName").closest("[data-admin-only]").style.display).toBe("none");
    app.set("newClassName", "Gizli Sınıf");
    await app.call("createTeacherClass");
    expect(app.text("classManageMsg")).toBe("Sınıf oluşturma yalnızca yöneticiye açıktır.");
    expect(app.fake.rows("teacher_classes").map(c => c.name)).toEqual(["5-A"]);
    // listede yalnızca yetkili sınıf var ve silme düğmesi yok
    expect(app.$$("#teacherClassesList button").some(b => b.textContent.includes("Sil"))).toBe(false);
  });

  it("createTeacherClass validates the name", async () => {
    app = await teacherApp({ user: MAIN_TEACHER });
    app.set("newClassName", "  ");
    await app.call("createTeacherClass");
    expect(app.text("classManageMsg")).toBe("Lütfen bir sınıf adı girin.");
  });

  it("creates a class in the DB and makes it active", async () => {
    app = await teacherApp({ user: MAIN_TEACHER });
    await app.call("teacherTab", "siniflarim");
    expect(app.byId("newClassName").closest("[data-admin-only]").style.display).not.toBe("none");
    app.set("newClassName", "Hafızlık 1");
    app.set("newClassLevel", "İleri");
    app.set("newClassDesc", "Cumartesi grubu");
    await app.call("createTeacherClass");
    await app.flush();
    const row = app.fake.rows("teacher_classes").find(c => c.name === "Hafızlık 1");
    expect(row).toMatchObject({ teacher_id: MAIN_TEACHER.id, level_label: "İleri", description: "Cumartesi grubu" });
    expect(app.g("seciliSinifId")).toBe(row.id);
    expect(app.text("classManageMsg")).toContain('✅ "Hafızlık 1" sınıfı oluşturuldu ve aktif sınıf olarak seçildi!');
    expect(app.byId("newClassName").value).toBe("");
    // active class has no students yet
    expect(app.text("students")).toBe("Seçili sınıf veya filtrede öğrenci bulunamadı.");
  });

  it("does not keep a phantom class when the DB insert fails", async () => {
    app = await teacherApp({ user: MAIN_TEACHER });
    app.fake.failNext("teacher_classes", "table missing", "insert");
    app.set("newClassName", "Yerel Sınıf");
    await app.call("createTeacherClass");
    expect(app.text("classManageMsg")).toBe('⚠️ "Yerel Sınıf" sınıfı oluşturulamadı: table missing');
    expect(app.g("ogretmenSiniflari").map(c => c.name)).toEqual(["5-A"]);
  });

  it("moves students via the class manager UI and filters by active class", async () => {
    const seed = baseSeed({ tables: { teacher_classes: [
      { id: "cls-5a", teacher_id: MAIN_TEACHER.id, name: "5-A", created_at: "2026-01-01" },
      { id: "c1", teacher_id: MAIN_TEACHER.id, name: "Hafızlık", created_at: "2026-01-02" }
    ] } });
    app = await teacherApp({ user: MAIN_TEACHER, seed });
    await app.call("teacherTab", "siniflarim");

    // Ali'yi Hafızlık'a ekle: 5-A'da da kalır (öğrenci birden çok sınıfta olabilir)
    expect(Array.from(app.byId("addToClass_c1").options).map(o => o.textContent))
      .toContain("Ali Yılmaz (ayrıca: 5-A)");
    app.set("addToClass_c1", "stu-ali");
    app.$$("#teacherClassesList button").filter(b => b.textContent.includes("+ Ekle"))[1].click();
    await app.flush();
    expect(app.fake.rows("class_students").filter(r => r.student_id === "stu-ali").map(r => r.class_id).sort()).toEqual(["c1", "cls-5a"]);
    expect(app.text("classManageMsg")).toBe('✅ Ali Yılmaz "Hafızlık" sınıfına eklendi ve kaydedildi.');
    expect(app.text("teacherClassesList")).toContain("1 Öğrenci");
    expect(app.text("teacherClassesList")).toContain("2 Öğrenci"); // 5-A: Ali + Ayşe

    // Ayşe'yi 5-A'dan Hafızlık'a TAŞI: yalnızca 5-A üyeliği değişir, Ali etkilenmez
    app.set("moveFrom_cls-5a_stu-ayse", "c1");
    app.$$("#teacherClassesList button").filter(b => b.textContent.trim() === "Taşı")
      .find(b => b.getAttribute("onclick").includes("stu-ayse")).click();
    await app.flush();
    expect(app.fake.rows("class_students").filter(r => r.student_id === "stu-ayse").map(r => r.class_id)).toEqual(["c1"]);
    expect(app.fake.rows("class_students").filter(r => r.student_id === "stu-ali").map(r => r.class_id).sort()).toEqual(["c1", "cls-5a"]);
    expect(app.text("classManageMsg")).toBe('✅ Ayşe Kaya "Hafızlık" sınıfına taşındı.');

    app.set("activeTeacherClassSelect", "c1");
    await app.call("onActiveTeacherClassChange");
    await app.flush();
    expect(app.$$(".student-mini-card").map(c => c.dataset.name).sort()).toEqual(["Ali Yılmaz", "Ayşe Kaya"]);
    expect(app.text("activeClassSummary")).toBe('· Aktif: "Hafızlık" (2 öğrenci)');

    // "Bu Sınıftan Çıkar" (Hafızlık, Ali): yalnızca o üyelik silinir; Ali 5-A'da kalır, Ayşe etkilenmez
    app.$$("#teacherClassesList button").filter(b => b.textContent.includes("Bu Sınıftan Çıkar"))
      .find(b => b.closest(".activity-item-card").querySelector("strong").textContent.includes("Hafızlık")
        && b.getAttribute("onclick").includes("stu-ali")).click();
    await app.flush();
    expect(app.fake.rows("class_students").filter(r => r.student_id === "stu-ali").map(r => r.class_id)).toEqual(["cls-5a"]);
    expect(app.fake.rows("class_students").filter(r => r.student_id === "stu-ayse").map(r => r.class_id)).toEqual(["c1"]);
    expect(app.$$(".student-mini-card").map(c => c.dataset.name)).toEqual(["Ayşe Kaya"]);
  });

  it("memberships survive a reload / another device: they come from the DB, not the browser", async () => {
    const seed = baseSeed({ tables: { teacher_classes: [
      { id: "cls-5a", teacher_id: MAIN_TEACHER.id, name: "5-A", created_at: "2026-01-01" },
      { id: "c-sabir", teacher_id: MAIN_TEACHER.id, name: "Sabır Sınıfı", created_at: "2026-01-02" }
    ] } });
    app = await teacherApp({ user: MAIN_TEACHER, seed });
    await app.call("addStudentToClass", "stu-ali", "c-sabir");
    await app.call("addStudentToClass", "stu-ayse", "c-sabir");
    const savedRows = app.fake.rows("class_students");
    expect(savedRows.filter(r => r.class_id === "c-sabir").map(r => r.student_id).sort()).toEqual(["stu-ali", "stu-ayse"]);
    // Üyelikler cihaza yazılmaz.
    const keys = Object.keys(app.window.localStorage).filter(k => k.includes("sinif"));
    expect(keys).toEqual([]);

    // Yeni oturum / başka cihaz: boş localStorage, aynı veritabanı.
    const seed2 = baseSeed({ tables: { teacher_classes: seed.tables.teacher_classes, class_students: savedRows } });
    const app2 = await teacherApp({ user: MAIN_TEACHER, seed: seed2 });
    expect(app2.call("getStudentsInClass", "c-sabir").map(s => s.full_name).sort()).toEqual(["Ali Yılmaz", "Ayşe Kaya"]);
    expect(app2.call("getStudentsInClass", "cls-5a").map(s => s.full_name).sort()).toEqual(["Ali Yılmaz", "Ayşe Kaya"]);
    app2.close?.();
  });

  it("a failed add shows an error and never shows the student in the class", async () => {
    const seed = baseSeed({ tables: { teacher_classes: [
      { id: "cls-5a", teacher_id: MAIN_TEACHER.id, name: "5-A", created_at: "2026-01-01" },
      { id: "c-sukur", teacher_id: MAIN_TEACHER.id, name: "Şükür Sınıfı", created_at: "2026-01-02" }
    ] } });
    app = await teacherApp({ user: MAIN_TEACHER, seed });
    app.fake.failNext("rpc:teacher_add_student_to_class", "network error", "rpc");
    const res = await app.call("addStudentToClass", "stu-ali", "c-sukur");
    expect(res.errorMsg).toBe("network error");
    expect(app.text("classManageMsg")).toBe("⚠️ Öğrenci sınıfa eklenemedi: network error");
    expect(app.call("getStudentsInClass", "c-sukur")).toEqual([]);
    expect(app.fake.rows("class_students").filter(r => r.class_id === "c-sukur")).toEqual([]);
  });

  it("a cancelled move changes nothing", async () => {
    const seed = baseSeed({ tables: { teacher_classes: [
      { id: "cls-5a", teacher_id: MAIN_TEACHER.id, name: "5-A", created_at: "2026-01-01" },
      { id: "c1", teacher_id: MAIN_TEACHER.id, name: "Hafızlık", created_at: "2026-01-02" }
    ] } });
    app = await teacherApp({ user: MAIN_TEACHER, seed, confirm: false });
    const res = await app.call("moveStudentToClass", "stu-ali", "cls-5a", "c1");
    expect(res.cancelled).toBe(true);
    expect(app.fake.state.calls.some(c => c.type === "rpc" && c.fn === "teacher_move_student_class")).toBe(false);
    expect(app.fake.rows("class_students").filter(r => r.student_id === "stu-ali").map(r => r.class_id)).toEqual(["cls-5a"]);
  });

  it("a teacher cannot pull a student from another class into their own", async () => {
    const seed = baseSeed({ tables: {
      teacher_classes: [
        { id: "cls-5a", teacher_id: MAIN_TEACHER.id, name: "5-A" },
        { id: "c-6b", teacher_id: MAIN_TEACHER.id, name: "6-B" }
      ],
      class_students: [{ id: "m1", class_id: "cls-5a", student_id: "stu-ali" }, { id: "m2", class_id: "c-6b", student_id: "stu-ayse" }]
    } });
    app = await teacherApp({ seed });
    await app.call("teacherTab", "siniflarim");
    // 6-B öğrencisi seçeneklerde bile yok
    expect(Array.from(app.byId("addToClass_cls-5a").options).map(o => o.value)).toEqual([""]);
    expect(app.$$(".student-mini-card").map(c => c.dataset.name)).toEqual(["Ali Yılmaz"]);
  });

  it("uses only the DB as source: a stale local class/membership cache is ignored", async () => {
    app = await teacherApp({ localStorage: {
      ["gelisim_takip_siniflar_v1_" + TEACHER.id]: [{ id: "c-eski", name: "Eski Yerel Sınıf" }],
      ["gelisim_takip_sinif_uyeleri_v1_" + TEACHER.id]: { "stu-ali": ["c-eski"] }
    } });
    expect(app.g("ogretmenSiniflari").map(c => c.name)).toEqual(["5-A"]);
    expect(app.g("sinifUyelikHaritasi")).toEqual({ "stu-ali": ["cls-5a"], "stu-ayse": ["cls-5a"] });
    expect(options("activeTeacherClassSelect")).toEqual(["📚 Tüm Sınıflarım (2)", "🏫 5-A (2 öğrenci)"]);
  });

  it("deleteTeacherClass removes class + memberships after confirm (admin)", async () => {
    app = await teacherApp({ user: MAIN_TEACHER });
    app.setVar("seciliSinifId", "cls-5a");
    await app.call("deleteTeacherClass", "cls-5a", "5-A");
    await app.flush();
    expect(app.fake.rows("teacher_classes")).toEqual([]);
    expect(app.fake.rows("class_students")).toEqual([]);
    expect(app.fake.rows("teacher_class_access")).toEqual([]);
    expect(app.g("seciliSinifId")).toBe("ALL");
    expect(app.g("sinifUyelikHaritasi")).toEqual({});
    expect(app.text("classManageMsg")).toBe('🗑️ "5-A" sınıfı silindi.');
  });

  it("deleteTeacherClass is refused for a normal teacher", async () => {
    app = await teacherApp();
    await app.call("deleteTeacherClass", "cls-5a", "5-A");
    expect(app.log.alerts).toContain("Sınıf silme yalnızca yöneticiye açıktır.");
    expect(app.fake.rows("teacher_classes").length).toBe(1);
  });

  it("deleteTeacherClass keeps everything when cancelled", async () => {
    app = await teacherApp({ user: MAIN_TEACHER, confirm: false });
    await app.call("deleteTeacherClass", "cls-5a", "5-A");
    expect(app.fake.rows("teacher_classes").length).toBe(1);
  });
});
