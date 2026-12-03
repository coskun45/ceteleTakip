// Sınıf bazlı yetkilendirme: istemci davranışı.
// Asıl güvenlik Supabase RLS'dedir (supabase/tests/class_access_rls.sql); burada ekranların
// yalnızca veritabanının döndürdüğünü gösterdiği ve yönetici akışlarının doğru RPC'leri çağırdığı test edilir.
import { describe, it, expect, afterEach } from "vitest";
import { teacherApp, loginViaForm, appErrors, baseSeed, MAIN_TEACHER, TEACHER } from "../helpers/fixtures.js";
import { loadApp } from "../helpers/loadApp.js";

let app;
afterEach(() => {
  if (app) expect(appErrors(app)).toEqual([]);
  app?.close();
  app = null;
});

const T2 = { id: "teacher-2", email: "ikinci@test.local", password: "ikinci123" };

// Sınıflar: 5-A (Ali), 6-B (Ayşe), 7-A (Can). Öğretmen-1: 5-A. Öğretmen-2: 5-A + 7-A.
function schoolSeed(extra = {}) {
  const seed = baseSeed({ tables: {
    teacher_classes: [
      { id: "c-5a", teacher_id: MAIN_TEACHER.id, name: "5-A", created_at: "2026-01-01" },
      { id: "c-6b", teacher_id: MAIN_TEACHER.id, name: "6-B", created_at: "2026-01-02" },
      { id: "c-7a", teacher_id: MAIN_TEACHER.id, name: "7-A", created_at: "2026-01-03" }
    ],
    class_students: [
      { id: "m1", class_id: "c-5a", student_id: "stu-ali" },
      { id: "m2", class_id: "c-6b", student_id: "stu-ayse" },
      { id: "m3", class_id: "c-7a", student_id: "stu-can" }
    ],
    teacher_class_access: [
      { teacher_id: TEACHER.id, class_id: "c-5a" },
      { teacher_id: T2.id, class_id: "c-5a" },
      { teacher_id: T2.id, class_id: "c-7a" }
    ],
    homeworks: [
      { id: "h-ali", student_id: "stu-ali", title: "Ali ödevi", assigned_at: "2026-11-24" },
      { id: "h-ayse", student_id: "stu-ayse", title: "Ayşe ödevi", assigned_at: "2026-11-24" }
    ],
    ...extra
  } });
  seed.tables.students.push({ id: "stu-can", user_id: "user-can", full_name: "Can Er", grade: 5, quran_level: "Tecvid" });
  seed.tables.profiles.push({ id: T2.id, full_name: "İkinci Öğretmen", role: "teacher" });
  seed.users.push(T2);
  return seed;
}

const cardNames = () => app.$$(".student-mini-card").map(c => c.dataset.name);
const classOptions = () => Array.from(app.byId("activeTeacherClassSelect").options).map(o => o.textContent);

describe("teacher sees only authorized classes", () => {
  it("5-A teacher sees only 5-A, its students and their homework", async () => {
    app = await teacherApp({ seed: schoolSeed() });
    expect(cardNames()).toEqual(["Ali Yılmaz"]);
    expect(classOptions()).toEqual(["📚 Tüm Sınıflarım (1)", "🏫 5-A (1 öğrenci)"]);
    expect(app.g("ogretmenSiniflari").map(c => c.name)).toEqual(["5-A"]);
    await app.call("teacherTab", "odevler");
    await app.flush();
    expect(app.text("odevlerBolumu")).not.toContain("Ayşe ödevi");
    // arama ile başka sınıfın öğrencisi bulunamaz
    app.set("studentSearchInput", "ayşe");
    app.call("filterStudentsList");
    expect(app.$$(".student-mini-card").filter(c => c.style.display !== "none")).toEqual([]);
  });

  it("a teacher with two classes sees exactly those two", async () => {
    app = await teacherApp({ seed: schoolSeed(), user: T2 });
    expect(cardNames()).toEqual(["Ali Yılmaz", "Can Er"]);
    expect(app.g("ogretmenSiniflari").map(c => c.name)).toEqual(["5-A", "7-A"]);
  });

  it("a teacher without classes sees no students and an explanatory notice", async () => {
    const seed = schoolSeed();
    seed.tables.teacher_class_access = [];
    app = await teacherApp({ seed });
    expect(cardNames()).toEqual([]);
    expect(app.visible("noClassNotice")).toBe(true);
    expect(app.text("noClassNotice")).toContain("Henüz size bir sınıf atanmadı");
    await app.call("teacherTab", "ogrenciekle");
    expect(app.text("studentClassAssignMulti")).toContain("Size atanmış sınıf yok");
  });

  it("the admin sees every class and student, including students without a class", async () => {
    const seed = schoolSeed();
    seed.tables.students.push({ id: "stu-yok", user_id: "user-yok", full_name: "Sınıfsız Öğrenci", grade: 5, quran_level: "Elif Ba" });
    app = await teacherApp({ seed, user: MAIN_TEACHER });
    expect(cardNames()).toEqual(["Ali Yılmaz", "Ayşe Kaya", "Can Er", "Sınıfsız Öğrenci"]);
    expect(app.g("ogretmenSiniflari").map(c => c.name)).toEqual(["5-A", "6-B", "7-A"]);
    expect(app.visible("noClassNotice")).toBe(false);
  });
});

describe("access changes", () => {
  it("revoking a class takes effect on the next load", async () => {
    const seed = schoolSeed();
    app = await teacherApp({ seed, user: T2 });
    expect(cardNames()).toEqual(["Ali Yılmaz", "Can Er"]);
    // yönetici 5-A yetkisini kaldırır
    const acc = app.fake.rows("teacher_class_access");
    acc.splice(acc.findIndex(a => a.teacher_id === T2.id && a.class_id === "c-5a"), 1);
    await app.call("loadStudents");
    await app.call("fetchTeacherClassesAndMembers");
    await app.call("refreshTeacherViewsForActiveClass");
    await app.flush();
    expect(cardNames()).toEqual(["Can Er"]);
  });

  it("a deactivated teacher cannot log in", async () => {
    const seed = schoolSeed();
    seed.tables.profiles.find(p => p.id === TEACHER.id).is_active = false;
    app = await loadApp({ seed });
    await loginViaForm(app, { type: "ogretmen", email: TEACHER.email, password: TEACHER.password });
    expect(app.text("message")).toBe("Hesabınızın erişimi yönetici tarafından geçici olarak kapatılmıştır. Lütfen yöneticinizle iletişime geçin.");
    expect(app.visible("app")).toBe(false);
    expect(app.fake.state.calls.some(c => c.type === "auth" && c.op === "signOut")).toBe(true);
  });
});

describe("admin: teacher management", () => {
  async function openManagement(seed = schoolSeed()) {
    app = await teacherApp({ seed, user: MAIN_TEACHER });
    await app.call("teacherTab", "ogretmenekle");
    await app.flush();
  }
  const card = id => app.$(`#teacherManageList [data-teacher-id="${id}"]`);

  it("lists teachers with their classes", async () => {
    await openManagement();
    expect(card(MAIN_TEACHER.id).textContent).toContain("Yönetici · tüm sınıflar");
    expect(card(T2.id).textContent).toContain("5-A");
    expect(card(T2.id).textContent).toContain("7-A");
    expect(card(TEACHER.id).textContent).not.toContain("6-B");
  });

  it("edits a teacher's classes (replace set atomically)", async () => {
    await openManagement();
    await app.call("toggleTeacherClassEditor", TEACHER.id);
    const cbs = app.$$(`#teacherClassEditorBox_${TEACHER.id} .teacher-class-cb`);
    expect(cbs.filter(c => c.checked).map(c => c.value)).toEqual(["c-5a"]);
    cbs.forEach(c => { c.checked = c.value === "c-6b"; });
    await app.call("saveTeacherClasses", TEACHER.id);
    await app.flush();
    expect(app.fake.state.calls.filter(c => c.type === "rpc" && c.fn === "admin_set_teacher_classes").at(-1).args)
      .toEqual({ p_teacher: TEACHER.id, p_class_ids: ["c-6b"] });
    expect(app.fake.rows("teacher_class_access").filter(a => a.teacher_id === TEACHER.id).map(a => a.class_id)).toEqual(["c-6b"]);
    expect(app.text("teacherAddMessage")).toBe("✅ Sınıf yetkileri güncellendi (hemen geçerli).");
  });

  it("temporarily closes and reopens access", async () => {
    await openManagement();
    await app.call("setTeacherActive", TEACHER.id, false);
    await app.flush();
    expect(app.fake.rows("profiles").find(p => p.id === TEACHER.id).is_active).toBe(false);
    expect(app.fake.rows("teacher_class_access").filter(a => a.teacher_id === TEACHER.id)).toEqual([]);
    expect(card(TEACHER.id).textContent).toContain("Erişim kapalı");
    await app.call("setTeacherActive", TEACHER.id, true);
    await app.flush();
    expect(app.fake.rows("profiles").find(p => p.id === TEACHER.id).is_active).toBe(true);
  });

  it("'Sil' deactivates the teacher and removes all class access (no data deleted)", async () => {
    await openManagement();
    await app.call("removeTeacher", T2.id);
    await app.flush();
    expect(app.fake.rows("profiles").find(p => p.id === T2.id)).toMatchObject({ role: "teacher", is_active: false });
    expect(app.fake.rows("teacher_class_access").filter(a => a.teacher_id === T2.id)).toEqual([]);
    expect(app.fake.rows("students").length).toBe(3);
  });

  it("assigns legacy content without a class to a class", async () => {
    await openManagement(schoolSeed({
      lesson_materials: [{ id: "m-old", title: "Eski not", class_id: null, created_at: "2026-10-01T00:00:00Z" }],
      lesson_sessions: [{ id: "l-old", title: "Eski ders", lesson_date: "2026-10-01", topic_covered: "x", attendance: {}, class_id: null }]
    }));
    expect(app.text("unassignedContentList")).toContain("Eski not");
    expect(app.text("unassignedContentList")).toContain("Eski ders");
    app.set("assignClass_m-old", "c-6b");
    await app.call("assignContentClass", "lesson_materials", "m-old");
    await app.flush();
    expect(app.fake.rows("lesson_materials")[0].class_id).toBe("c-6b");
    expect(app.text("unassignedContentList")).not.toContain("Eski not");
  });

  it("is not reachable for a normal teacher", async () => {
    app = await teacherApp({ seed: schoolSeed() });
    await app.call("loadTeacherManagement");
    expect(app.fake.state.calls.some(c => c.type === "rpc" && c.fn === "admin_list_teachers")).toBe(false);
    expect(app.byId("ogretmenEkleButonu").style.display).toBe("none");
  });
});

describe("class-scoped content", () => {
  it("lesson materials need a class when the teacher has several", async () => {
    app = await teacherApp({ seed: schoolSeed(), user: T2 });
    await app.call("teacherTab", "dersnotlari");
    expect(Array.from(app.byId("dersNotuSinif").options).map(o => o.value)).toEqual(["", "c-5a", "c-7a"]);
    app.set("dersNotuBaslik", "Konu");
    await app.call("dersNotuEkle");
    expect(app.log.alerts.at(-1)).toContain("Lütfen ders notunun ait olduğu sınıfı seçin");
    app.set("dersNotuSinif", "c-7a");
    await app.call("dersNotuEkle");
    expect(app.fake.rows("lesson_materials")[0]).toMatchObject({ title: "Konu", class_id: "c-7a" });
  });

  it("lesson sessions store the class and attendance only for its students", async () => {
    app = await teacherApp({ seed: schoolSeed(), user: T2 });
    await app.call("teacherTab", "derskatilim");
    app.set("lessonSessionTitle", "Ders");
    app.set("lessonSessionTopic", "Konu");
    await app.call("saveLessonSession");
    expect(app.text("lessonSessionMsg")).toBe("Lütfen dersin ait olduğu sınıfı seçin.");
    app.set("lessonSessionClass", "c-7a");
    await app.call("saveLessonSession");
    const row = app.fake.rows("lesson_sessions")[0];
    expect(row.class_id).toBe("c-7a");
    expect(Object.keys(row.attendance)).toEqual(["stu-can"]);
  });

  it("does not fall back to a public URL when a signed URL is refused", async () => {
    app = await teacherApp({ seed: schoolSeed() });
    const storage = app.window.supabase; // fake client factory; patch the active client's signer
    expect(storage).toBeTruthy();
    const db = app.g("db");
    db.storage.from = () => ({ createSignedUrl: async () => ({ data: null, error: { message: "Object not found" } }) });
    expect(await app.call("resolveAccessibleFileUrl", "c/c-6b/gizli.pdf")).toBe(null);
  });
});

// Kod incelemesinde bulunan hatalar için regresyon testleri.
describe("review regressions", () => {
  const twoClassTeacherSeed = () => {
    const seed = schoolSeed();
    seed.tables.teacher_class_access.push({ teacher_id: TEACHER.id, class_id: "c-6b" }); // öğretmen-1: 5-A + 6-B
    return seed;
  };

  it("a teacher adds a student to a second own class without removing the first", async () => {
    app = await teacherApp({ seed: twoClassTeacherSeed() });
    const res = await app.call("addStudentToClass", "stu-ali", "c-6b");
    expect(res.errorMsg).toBe(null);
    expect(app.fake.state.calls.filter(c => c.type === "rpc" && c.fn === "teacher_add_student_to_class").map(c => c.args))
      .toEqual([{ p_student_id: "stu-ali", p_class_id: "c-6b" }]);
    expect(app.fake.state.calls.some(c => c.type === "rpc" && c.fn === "teacher_move_student_class")).toBe(false);
    expect(app.fake.rows("class_students").filter(r => r.student_id === "stu-ali").map(r => r.class_id).sort()).toEqual(["c-5a", "c-6b"]);
    expect(app.g("sinifUyelikHaritasi")["stu-ali"].sort()).toEqual(["c-5a", "c-6b"]);
    expect(cardNames()).toContain("Ali Yılmaz");
  });

  it("a teacher moves a student between two of their own classes in one server step", async () => {
    app = await teacherApp({ seed: twoClassTeacherSeed() });
    const res = await app.call("moveStudentToClass", "stu-ali", "c-5a", "c-6b");
    expect(res.errorMsg).toBe(null);
    expect(app.fake.state.calls.filter(c => c.type === "rpc" && c.fn === "teacher_move_student_class").map(c => c.args))
      .toEqual([{ p_student_id: "stu-ali", p_class_id: "c-6b", p_from_class_id: "c-5a" }]);
    expect(app.fake.rows("class_students").filter(r => r.student_id === "stu-ali").map(r => r.class_id)).toEqual(["c-6b"]);
    expect(cardNames()).toContain("Ali Yılmaz"); // sınıfsız kalıp kaybolmaz
  });

  it("a refused move leaves the student where they were", async () => {
    app = await teacherApp({ seed: schoolSeed() });
    const res = await app.call("addStudentToClass", "stu-ali", "c-7a"); // 7-A'ya yetkisi yok
    expect(res.errorMsg).toBe("permission denied");
    expect(app.text("classManageMsg")).toBe("⚠️ Öğrenci sınıfa eklenemedi: permission denied");
    expect(app.fake.rows("class_students").filter(r => r.student_id === "stu-ali").map(r => r.class_id)).toEqual(["c-5a"]);
  });

  it("review audio is stored in the student's own folder, not the class folder", async () => {
    app = await teacherApp({ seed: schoolSeed({ homework_submissions: [
      { id: "sub-1", homework_id: "h-ali", student_id: "stu-ali", answer_text: "x", status: "submitted" }
    ] }) });
    app.call("getReviewAudioList", "rev_audio_sub-1").push(new app.window.Blob(["a"], { type: "audio/webm" }));
    const uploaded = await app.call("uploadTeacherReviewAudiosIfAny", "sub-1");
    expect(uploaded[0].path).toMatch(/^s\/stu-ali\/odev_kontrol_sesleri\//);
  });

  it("attendance rows follow the selected lesson class", async () => {
    app = await teacherApp({ seed: schoolSeed(), user: T2 });
    await app.call("teacherTab", "derskatilim");
    expect(app.$$('#lessonAttendanceInputs select[id^="att_"]').map(s => s.id).sort()).toEqual(["att_stu-ali", "att_stu-can"]);
    app.set("att_stu-can", "İzinli");
    app.set("lessonSessionClass", "c-7a");
    app.byId("lessonSessionClass").dispatchEvent(new app.window.Event("change"));
    expect(app.$$('#lessonAttendanceInputs select[id^="att_"]').map(s => s.id)).toEqual(["att_stu-can"]);
    expect(app.byId("att_stu-can").value).toBe("İzinli"); // seçim korunur
  });

  it("keeps the admin's class choices in the add-teacher form across refreshes", async () => {
    app = await teacherApp({ seed: schoolSeed(), user: MAIN_TEACHER });
    await app.call("teacherTab", "ogretmenekle");
    app.$$("#teacherClassAssign .teacher-class-cb").find(c => c.value === "c-6b").checked = true;
    app.call("populateClassSelectors");
    expect(app.$$("#teacherClassAssign .teacher-class-cb:checked").map(c => c.value)).toEqual(["c-6b"]);
  });

  it("shows a notice instead of silently hiding students when memberships cannot be read", async () => {
    app = await teacherApp({ seed: schoolSeed() });
    app.fake.failNext("class_students", "network error", "select");
    await app.call("fetchTeacherClassesAndMembers");
    expect(app.visible("noClassNotice")).toBe(true);
    expect(app.text("noClassNotice")).toContain("Sınıf bilgileriniz alınamadı");
  });

  it("a deactivated teacher with a saved session is signed out with the right message", async () => {
    const seed = schoolSeed();
    seed.tables.profiles.find(p => p.id === TEACHER.id).is_active = false;
    seed.session = { access_token: "t", user: { id: TEACHER.id, email: TEACHER.email } };
    app = await loadApp({ seed });
    await app.flush();
    expect(app.text("message")).toBe("Hesabınızın erişimi yönetici tarafından geçici olarak kapatılmıştır. Lütfen yöneticinizle iletişime geçin.");
    expect(app.visible("app")).toBe(false);
  });

  it("shows a placeholder when a file link fails for a transient reason, nothing when access is denied", async () => {
    app = await teacherApp({ seed: schoolSeed() });
    const db = app.g("db");
    db.storage.from = () => ({ createSignedUrl: async p => ({ data: null, error: { message: p.includes("gizli") ? "Object not found" : "Failed to fetch" } }) });
    const html = await app.call("renderAttachmentsHTML", { path: "s/stu-ali/a.pdf", name: "a.pdf" }, [{ path: "c/c-6b/gizli.pdf", name: "gizli.pdf" }]);
    expect(html).toContain("a.pdf şu anda yüklenemedi");
    expect(html).not.toContain("gizli.pdf");
  });
});
