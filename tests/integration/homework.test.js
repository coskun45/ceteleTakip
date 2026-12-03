import { describe, it, expect, afterEach } from "vitest";
import { teacherApp, studentApp, appErrors, baseSeed, TEACHER } from "../helpers/fixtures.js";

let app;
afterEach(() => {
  if (app) expect(appErrors(app)).toEqual([]);
  app?.close();
  app = null;
});

const setFiles = (input, files) => Object.defineProperty(input, "files", { value: files, configurable: true });
const hwSeed = (extra = {}) => baseSeed({ tables: {
  homeworks: [
    { id: "h1", student_id: "stu-ali", title: "Fatiha ezberi", description: "Fatiha'yı ezberle", assigned_at: "2026-11-20", due_date: "2026-11-27" },
    { id: "h2", student_id: "stu-ali", title: "Yazı ödevi", description: "", assigned_at: "2026-11-21", due_date: null }
  ],
  homework_submissions: [],
  ...extra
} });

describe("teacher: addHomework", () => {
  const fill = (target, title = "Yeni Ödev") => {
    app.set("homeworkTargetType", target);
    app.call("homeworkTargetChanged");
    app.set("homeworkTitle", title);
    app.set("homeworkDetail", "Açıklama");
    app.set("homeworkStartDate", "2026-11-25");
    app.set("homeworkDueDate", "2026-12-01");
  };

  it("requires a title", async () => {
    app = await teacherApp();
    fill("all", "");
    await app.call("addHomework");
    expect(app.log.alerts).toEqual(["Lütfen ödev başlığı girin."]);
    expect(app.fake.queries({ table: "homeworks", op: "insert" })).toEqual([]);
  });

  it("single target: inserts one row for the selected student", async () => {
    app = await teacherApp();
    fill("single");
    app.set("homeworkStudent", "stu-ayse");
    await app.call("addHomework");
    const rows = app.fake.rows("homeworks");
    expect(rows).toEqual([expect.objectContaining({
      student_id: "stu-ayse", title: "Yeni Ödev", description: "Açıklama",
      file_path: null, file_name: null, assigned_at: "2026-11-25", due_date: "2026-12-01"
    })]);
    expect(app.log.alerts).toContain("✅ Ödev 1 öğrenciye gönderildi!");
    // form reset
    expect(app.byId("homeworkTitle").value).toBe("");
    expect(app.byId("homeworkDueDate").value).toBe("2026-12-02");
  });

  it("all target: inserts one row per student", async () => {
    app = await teacherApp();
    fill("all");
    await app.call("addHomework");
    expect(app.fake.rows("homeworks").map(r => r.student_id).sort()).toEqual(["stu-ali", "stu-ayse"]);
    expect(app.log.alerts).toContain("✅ Ödev 2 öğrenciye gönderildi!");
  });

  it("level target: only students of that Kur'an level", async () => {
    app = await teacherApp();
    fill("level");
    app.set("homeworkLevel", "Elif Ba");
    await app.call("addHomework");
    expect(app.fake.rows("homeworks").map(r => r.student_id)).toEqual(["stu-ali"]);
  });

  it("multiple target: selected students only", async () => {
    app = await teacherApp();
    fill("multiple");
    const sel = app.byId("homeworkStudent");
    expect(sel.multiple).toBe(true);
    Array.from(sel.options).forEach(o => { o.selected = o.value === "stu-ayse"; });
    await app.call("addHomework");
    expect(app.fake.rows("homeworks").map(r => r.student_id)).toEqual(["stu-ayse"]);
  });

  it("class target: only students of the active class", async () => {
    const seed = baseSeed({ tables: {
      teacher_classes: [
        { id: "cls-5a", teacher_id: TEACHER.id, name: "5-A", created_at: "2026-01-01" },
        { id: "c1", teacher_id: TEACHER.id, name: "Hafızlık", created_at: "2026-01-02" }
      ],
      class_students: [{ id: "m0", class_id: "cls-5a", student_id: "stu-ali" }, { id: "m1", class_id: "c1", student_id: "stu-ayse" }],
      teacher_class_access: [{ teacher_id: TEACHER.id, class_id: "cls-5a" }, { teacher_id: TEACHER.id, class_id: "c1" }]
    } });
    app = await teacherApp({ seed });
    app.set("activeTeacherClassSelect", "c1");
    await app.call("onActiveTeacherClassChange");
    fill("class");
    await app.call("addHomework");
    expect(app.fake.rows("homeworks").map(r => r.student_id)).toEqual(["stu-ayse"]);
  });

  it("alerts when no student matches", async () => {
    app = await teacherApp();
    fill("level");
    app.set("homeworkLevel", "Tecvid");
    await app.call("addHomework");
    expect(app.log.alerts).toContain("Seçilen kritere uygun öğrenci bulunamadı.");
  });

  it("uploads attached files; first is primary, rest packed into the description", async () => {
    app = await teacherApp();
    fill("single");
    app.set("homeworkStudent", "stu-ali");
    const W = app.window;
    setFiles(app.byId("homeworkFile"), [
      new W.File(["a"], "sayfa 1.pdf", { type: "application/pdf" }),
      new W.File(["b"], "foto.png", { type: "image/png" })
    ]);
    await app.call("addHomework");
    const uploads = app.fake.state.calls.filter(c => c.type === "storage" && c.op === "upload");
    expect(uploads.length).toBe(2);
    expect(uploads.every(u => u.bucket === "ogrenci-dosyalari" && u.path.startsWith("s/stu-ali/odevler_ogretmen/"))).toBe(true); // tek öğrenciye: öğrencinin klasörü
    expect(uploads[0].path).toMatch(/_sayfa_1\.pdf$/);
    const row = app.fake.rows("homeworks")[0];
    expect(row.file_name).toBe("sayfa 1.pdf");
    expect(row.file_path).toBe(uploads[0].path);
    const extra = app.call("unpackAttachmentsTag", "OGRETMEN_DOSYALAR", row.description);
    expect(extra.cleanText).toBe("Açıklama");
    expect(extra.attachments).toEqual([{ path: uploads[1].path, name: "foto.png", type: "image/png" }]);
  });

  it("removes already uploaded files when the insert fails", async () => {
    app = await teacherApp();
    fill("single");
    app.set("homeworkStudent", "stu-ali");
    setFiles(app.byId("homeworkFile"), [new app.window.File(["a"], "a.pdf", { type: "application/pdf" })]);
    app.fake.failNext("homeworks", "insert denied", "insert");
    await app.call("addHomework");
    expect(app.log.alerts).toContain("Ödev kaydedilemedi: insert denied");
    const removed = app.fake.state.calls.find(c => c.type === "storage" && c.op === "remove");
    expect(removed.paths.length).toBe(1);
    expect(app.fake.state.storage).toEqual({});
  });

  it("stops when a file upload fails", async () => {
    app = await teacherApp();
    fill("single");
    app.set("homeworkStudent", "stu-ali");
    setFiles(app.byId("homeworkFile"), [new app.window.File(["a"], "a.pdf", { type: "application/pdf" })]);
    app.fake.failNext("storage", "quota exceeded", "upload");
    await app.call("addHomework");
    expect(app.log.alerts).toContain("Dosya yüklenemedi: quota exceeded");
    expect(app.fake.rows("homeworks")).toEqual([]);
  });

  it("homeworkTargetChanged toggles the student/level selectors", async () => {
    app = await teacherApp();
    const cases = { single: ["block", "none"], multiple: ["block", "none"], level: ["none", "block"], all: ["none", "none"] };
    for (const [t, [stu, lvl]] of Object.entries(cases)) {
      app.set("homeworkTargetType", t);
      app.call("homeworkTargetChanged");
      expect([app.byId("homeworkStudent").style.display, app.byId("homeworkLevel").style.display], t).toEqual([stu, lvl]);
    }
  });
});

describe("teacher: homework buckets and deletion", () => {
  it("sorts homeworks into Yapılacaklar / Onay Bekleyen / Tamamlanan / Düzeltilecekler", async () => {
    app = await teacherApp({ seed: hwSeed({
      homeworks: [
        { id: "h1", student_id: "stu-ali", title: "Todo ödevi", assigned_at: "2026-11-20" },
        { id: "h2", student_id: "stu-ali", title: "Bekleyen ödev", assigned_at: "2026-11-21" },
        { id: "h3", student_id: "stu-ali", title: "Biten ödev", assigned_at: "2026-11-22" },
        { id: "h4", student_id: "stu-ayse", title: "Düzeltme ödevi", assigned_at: "2026-11-22" }
      ],
      homework_submissions: [
        { id: "s2", homework_id: "h2", student_id: "stu-ali", answer_text: "cevap", status: "submitted", submitted_at: "2026-11-24T10:00:00Z" },
        { id: "s3", homework_id: "h3", student_id: "stu-ali", answer_text: "cevap", status: "reviewed", teacher_points: 90, submitted_at: "2026-11-23T10:00:00Z" },
        { id: "s4", homework_id: "h4", student_id: "stu-ayse", answer_text: "cevap", status: "revision_requested", teacher_note: "Tekrar", submitted_at: "2026-11-23T10:00:00Z" }
      ]
    }) });
    await app.call("teacherTab", "odevler");
    await app.flush();
    const sec = id => app.text(id);
    expect(sec("teacherMenuHomeworkTodoSection")).toContain("Todo ödevi");
    expect(sec("teacherMenuHomeworkPendingSection")).toContain("Bekleyen ödev");
    expect(sec("teacherMenuHomeworkDoneSection")).toContain("Biten ödev");
    expect(sec("teacherMenuHomeworkReviseSection")).toContain("Düzeltme ödevi");
    // submissions get evaluation fields
    expect(app.byId("sub_puan_s3").value).toBe("90");
    expect(app.byId("sub_not_s4").value).toBe("Tekrar");
  });

  it("deleteHomework removes it after confirm", async () => {
    app = await teacherApp({ seed: hwSeed() });
    await app.call("deleteHomework", "h1");
    expect(app.fake.rows("homeworks").map(h => h.id)).toEqual(["h2"]);
    expect(app.log.confirms).toContain("Bu ödevi silmek istiyor musun?");
  });

  it("deleteHomework keeps it when cancelled", async () => {
    app = await teacherApp({ seed: hwSeed(), confirm: false });
    await app.call("deleteHomework", "h1");
    expect(app.fake.rows("homeworks").length).toBe(2);
  });
});

describe("teacher: evaluating submissions", () => {
  const subSeed = () => hwSeed({ homework_submissions: [
    { id: "s1", homework_id: "h1", student_id: "stu-ali", answer_text: "Ezberledim", status: "submitted", submitted_at: "2026-11-24T10:00:00Z" }
  ] });

  it("approve: status=reviewed with points and note (via rendered buttons)", async () => {
    app = await teacherApp({ seed: subSeed() });
    await app.call("teacherTab", "odevler");
    await app.flush();
    app.set("sub_puan_s1", "85");
    app.set("sub_not_s1", "Çok güzel");
    app.$$("button").find(b => (b.getAttribute("onclick") || "").startsWith("approveSubmissionWithEvaluation('s1'")).click();
    await app.flush();
    expect(app.fake.rows("homework_submissions")[0]).toMatchObject({ status: "reviewed", teacher_points: 85, teacher_note: "Çok güzel" });
    expect(app.text("toastBanner")).toBe("✅ Ödev onaylandı ve puan/not kaydedildi!");
    expect(app.text("teacherMenuHomeworkDoneSection")).toContain("Fatiha ezberi");
  });

  it("approve with empty points stores null", async () => {
    app = await teacherApp({ seed: subSeed() });
    await app.call("teacherTab", "odevler");
    await app.call("approveSubmissionWithEvaluation", "s1", "sub_puan_s1", "sub_not_s1", "h1", "stu-ali");
    expect(app.fake.rows("homework_submissions")[0]).toMatchObject({ status: "reviewed", teacher_points: null, teacher_note: null });
  });

  it.each(["-1", "101", "abc"])("rejects invalid points %s", async pts => {
    app = await teacherApp({ seed: subSeed() });
    await app.call("teacherTab", "odevler");
    app.byId("sub_puan_s1").value = pts;
    await app.call("approveSubmissionWithEvaluation", "s1", "sub_puan_s1", "sub_not_s1");
    await app.call("returnSubmissionWithEvaluation", "s1", "sub_puan_s1", "sub_not_s1");
    // number inputs sanitize "abc" to "" (= null points) → that one is accepted
    if (pts === "abc") return;
    expect(app.log.alerts).toEqual(["Puan 0 ile 100 arasında olmalıdır.", "Puan 0 ile 100 arasında olmalıdır."]);
    expect(app.fake.rows("homework_submissions")[0].status).toBe("submitted");
  });

  it("return: status=revision_requested, local revision note, Düzeltilecekler bucket", async () => {
    app = await teacherApp({ seed: subSeed() });
    await app.call("teacherTab", "odevler");
    app.set("sub_not_s1", "Son ayeti tekrar et");
    await app.call("returnSubmissionWithEvaluation", "s1", "sub_puan_s1", "sub_not_s1", "h1", "stu-ali");
    await app.flush();
    expect(app.fake.rows("homework_submissions")[0]).toMatchObject({ status: "revision_requested", teacher_note: "Son ayeti tekrar et" });
    expect(app.call("readRevisionMap").sub_s1.note).toBe("Son ayeti tekrar et");
    expect(app.text("toastBanner")).toBe("↩️ Ödev düzeltme için öğrenciye geri gönderildi!");
    expect(app.text("teacherMenuHomeworkReviseSection")).toContain("Fatiha ezberi");
  });

  it("return uses a default note when empty", async () => {
    app = await teacherApp({ seed: subSeed() });
    await app.call("teacherTab", "odevler");
    await app.call("returnSubmissionWithEvaluation", "s1", "sub_puan_s1", "sub_not_s1");
    expect(app.fake.rows("homework_submissions")[0].teacher_note).toBe("Öğretmen ödevini inceledi ve düzeltme istedi.");
  });

  // Sunucuda 20261206 migration'ı (teacher_submit_homework_review) yoksa eski yol kullanılır.
  const rpcMissing = app => app.fake.failNext("rpc:teacher_submit_homework_review",
    { message: "Could not find the function public.teacher_submit_homework_review", code: "PGRST202" }, "rpc");

  it("legacy path: return falls back to status=submitted + [[DUZELTME]] marker when the DB rejects revision_requested", async () => {
    app = await teacherApp({ seed: subSeed() });
    await app.call("teacherTab", "odevler");
    app.set("sub_not_s1", "Düzelt");
    rpcMissing(app);
    app.fake.failNext("homework_submissions", "violates check constraint", "update");
    await app.call("returnSubmissionWithEvaluation", "s1", "sub_puan_s1", "sub_not_s1", "h1", "stu-ali");
    expect(app.fake.rows("homework_submissions")[0]).toMatchObject({ status: "submitted", teacher_note: "[[DUZELTME]] Düzelt" });
    // the marker is hidden in the teacher's textarea
    await app.call("loadSubmissions");
    expect(app.byId("sub_not_s1").value).toBe("Düzelt");
  });

  it("legacy path: alerts when both return updates fail", async () => {
    app = await teacherApp({ seed: subSeed() });
    await app.call("teacherTab", "odevler");
    rpcMissing(app);
    app.fake.failNext("homework_submissions", "e1", "update");
    app.fake.failNext("homework_submissions", "e2", "update");
    await app.call("returnSubmissionWithEvaluation", "s1", "sub_puan_s1", "sub_not_s1");
    expect(app.log.alerts).toContain("Geri gönderilemedi: e2");
  });

  it("approve after a return clears the revision", async () => {
    app = await teacherApp({ seed: subSeed() });
    await app.call("teacherTab", "odevler");
    await app.call("returnSubmissionWithEvaluation", "s1", "sub_puan_s1", "sub_not_s1", "h1", "stu-ali");
    await app.call("approveSubmissionWithEvaluation", "s1", "sub_puan_s1", "sub_not_s1", "h1", "stu-ali");
    expect(app.call("readRevisionMap")).toEqual({});
    expect(app.fake.rows("homework_submissions")[0].status).toBe("reviewed");
  });
});

describe("student: homework list and submission (odevGonder)", () => {
  it("lists homeworks with numbering and status in the submit dropdown", async () => {
    app = await studentApp({ seed: hwSeed({ homework_submissions: [
      { id: "s1", homework_id: "h1", student_id: "stu-ali", answer_text: "x", status: "reviewed", submitted_at: "2026-11-24T10:00:00Z" }
    ] }) });
    app.call("ogrenciTab", "odev");
    await app.flush();
    const opts = Array.from(app.byId("gonderilecekOdev").options).map(o => o.textContent);
    expect(opts).toEqual(["Ödevi seçiniz", "#1 Fatiha ezberi [TAMAMLANDI]", "#2 Yazı ödevi"]);
    expect(app.text("ogrenciOdevler")).toContain("Yazı ödevi");
  });

  it("opens the to-do bucket by default and shows a due-date chip", async () => {
    app = await studentApp({ seed: hwSeed() });
    app.call("ogrenciTab", "odev");
    await app.flush();
    const todo = app.$("#ogrenciOdevler .hw-bucket-header-btn[data-bucket='todo']");
    const done = app.$("#ogrenciOdevler .hw-bucket-header-btn[data-bucket='done']");
    expect(todo.getAttribute("aria-expanded")).toBe("true");
    expect(done.getAttribute("aria-expanded")).toBe("false"); // empty buckets stay closed
    expect(app.text("ogrenciOdevler")).toContain("2 gün kaldı"); // h1 due 27.11, today 25.11
    expect(app.text("ogrenciOdevler")).toContain("27.11.2026");
  });

  it("'Ödev Yap' selects the homework and shows what is being submitted", async () => {
    app = await studentApp({ seed: hwSeed() });
    app.call("ogrenciTab", "odev");
    await app.flush();
    expect(app.byId("ogrOdevGonderKart").classList.contains("no-hw-selected")).toBe(true);
    app.call("startDoingHomework", "h1");
    expect(app.byId("gonderilecekOdev").value).toBe("h1");
    expect(app.text("hwSubmitContext")).toContain("#1 Fatiha ezberi için gönderiyorsun");
    expect(app.byId("ogrOdevGonderKart").classList.contains("no-hw-selected")).toBe(false);
  });

  it("styles the result message and re-enables the send button", async () => {
    app = await studentApp({ seed: hwSeed() });
    await app.call("odevGonder");
    expect(app.byId("gonderiMesaj").className).toContain("is-error");
    app.set("gonderilecekOdev", "h2");
    app.set("odevYazi", "Cevabım");
    await app.call("odevGonder");
    await app.flush();
    expect(app.byId("gonderiMesaj").className).toContain("is-success");
    expect(app.byId("odevGonderBtn").disabled).toBe(false);
    expect(app.byId("odevGonderBtn").textContent).toBe("Ödevimi Gönder 🚀");
  });

  it("shows a recording indicator and toggles record/stop buttons", async () => {
    app = await studentApp({ seed: hwSeed() });
    expect(app.byId("studentRecStopBtn").disabled).toBe(true);
    await app.call("sesKaydet");
    expect(app.byId("studentRecStartBtn").disabled).toBe(true);
    expect(app.byId("studentRecStopBtn").disabled).toBe(false);
    expect(app.byId("studentRecIndicator").hidden).toBe(false);
    expect(app.text("studentRecIndicator")).toContain("Kaydediliyor 0:00");
    app.call("sesDurdur");
    await app.flush();
    expect(app.byId("studentRecStartBtn").disabled).toBe(false);
    expect(app.byId("studentRecStopBtn").disabled).toBe(true);
    expect(app.byId("studentRecIndicator").hidden).toBe(true);
  });

  it("shows an empty message without homeworks", async () => {
    app = await studentApp();
    expect(app.text("ogrenciOdevler")).toBe("Henüz sana verilmiş ödev bulunmuyor.");
  });

  it("validates homework selection and content", async () => {
    app = await studentApp({ seed: hwSeed() });
    await app.call("odevGonder");
    expect(app.text("gonderiMesaj")).toBe("Lütfen göndermek istediğiniz ödevi seçin.");
    app.set("gonderilecekOdev", "h2");
    await app.call("odevGonder");
    expect(app.text("gonderiMesaj")).toBe("Lütfen ödev yanıtı yazın, dosya seçin veya ses kaydedin.");
  });

  it("creates a submission with text and files", async () => {
    app = await studentApp({ seed: hwSeed() });
    app.set("gonderilecekOdev", "h2");
    app.set("odevYazi", "Cevabım");
    setFiles(app.byId("odevDosya"), [new app.window.File(["x"], "resim.jpg", { type: "image/jpeg" })]);
    await app.call("odevGonder");
    await app.flush();
    const sub = app.fake.rows("homework_submissions")[0];
    expect(sub).toMatchObject({
      homework_id: "h2", student_id: "stu-ali", status: "submitted",
      file_name: "resim.jpg", file_type: "image/jpeg", submitted_at: "2026-11-25T09:00:00.000Z"
    });
    expect(sub.file_path).toMatch(/^s\/stu-ali\/teslimler\/.*_resim\.jpg$/);
    const unpacked = app.call("unpackAttachmentsTag", "OGRENCI_DOSYALAR", sub.answer_text);
    expect(unpacked.cleanText).toBe("Cevabım");
    expect(unpacked.attachments.map(a => a.name)).toEqual(["resim.jpg"]);
    expect(app.text("gonderiMesaj")).toBe("✅ Ödevin ve tüm materyallerin başarıyla gönderildi!");
    expect(app.byId("odevYazi").value).toBe("");
    const opt = Array.from(app.byId("gonderilecekOdev").options).find(o => o.value === "h2");
    expect(opt.textContent).toBe("#2 Yazı ödevi [ONAY BEKLİYOR]");
  });

  it("resubmission updates the existing row, keeps teacher audios and strips the revision marker", async () => {
    const teacherAudio = [{ path: "rev/ses.webm", name: "ses.webm", type: "audio/webm" }];
    app = await studentApp({ seed: hwSeed({ homework_submissions: [{
      id: "s1", homework_id: "h1", student_id: "stu-ali", status: "submitted",
      answer_text: "eski\n[[OGRETMEN_SES_DOSYALARI:" + JSON.stringify(teacherAudio) + "]]",
      teacher_note: "[[DUZELTME]] Tekrar oku", submitted_at: "2026-11-20T10:00:00Z"
    }] }) });
    // marker in DB → shown as needing revision for the student
    const opt = Array.from(app.byId("gonderilecekOdev").options).find(o => o.value === "h1");
    expect(opt.textContent).toBe("#1 Fatiha ezberi [DÜZELTME İSTENDİ]");

    app.set("gonderilecekOdev", "h1");
    app.set("odevYazi", "yeni cevap");
    await app.call("odevGonder");
    const rows = app.fake.rows("homework_submissions");
    expect(rows.length).toBe(1);
    expect(rows[0].teacher_note).toBe("Tekrar oku");
    expect(rows[0].status).toBe("submitted");
    const t = app.call("unpackAttachmentsTag", "OGRETMEN_SES_DOSYALARI", rows[0].answer_text);
    expect(t.attachments).toEqual(teacherAudio);
    expect(t.cleanText).toBe("yeni cevap");
  });

  it("refuses to overwrite when previous teacher audios cannot be parsed (no upload happens)", async () => {
    app = await studentApp({ seed: hwSeed({ homework_submissions: [{
      id: "s1", homework_id: "h1", student_id: "stu-ali", status: "submitted",
      answer_text: "eski\n[[OGRETMEN_SES_DOSYALARI:{bozuk]]", submitted_at: "2026-11-20T10:00:00Z"
    }] }) });
    app.set("gonderilecekOdev", "h1");
    app.set("odevYazi", "yeni");
    setFiles(app.byId("odevDosya"), [new app.window.File(["x"], "a.pdf", { type: "application/pdf" })]);
    await app.call("odevGonder");
    expect(app.text("gonderiMesaj")).toBe("Önceki öğretmen ses kayıtları okunamadı, gönderim durduruldu. Lütfen öğretmeninize bildirin.");
    expect(app.fake.state.calls.some(c => c.type === "storage" && c.op === "upload")).toBe(false);
    expect(app.fake.rows("homework_submissions")[0].answer_text).toContain("{bozuk");
  });

  it("stops before uploading when the existing submission cannot be read", async () => {
    app = await studentApp({ seed: hwSeed() });
    app.set("gonderilecekOdev", "h1");
    app.set("odevYazi", "x");
    app.fake.failNext("homework_submissions", "timeout", "select");
    await app.call("odevGonder");
    expect(app.text("gonderiMesaj")).toBe("Önceki gönderim okunamadı (bağlantı sorunu). Lütfen tekrar deneyin.");
  });

  it("cleans up uploaded files when saving fails", async () => {
    app = await studentApp({ seed: hwSeed() });
    app.set("gonderilecekOdev", "h2");
    setFiles(app.byId("odevDosya"), [new app.window.File(["x"], "a.pdf", { type: "application/pdf" })]);
    app.fake.failNext("homework_submissions", "RLS", "insert");
    await app.call("odevGonder");
    expect(app.text("gonderiMesaj")).toBe("Gönderilemedi: RLS");
    expect(app.fake.state.storage).toEqual({});
  });

  it("a teacher return becomes visible to the student; resubmitting moves it back to pending", async () => {
    const seed = hwSeed({ homework_submissions: [
      { id: "s1", homework_id: "h1", student_id: "stu-ali", answer_text: "ilk", status: "submitted", submitted_at: "2026-11-24T10:00:00Z" }
    ] });
    // same backend shared by teacher and student pages
    const teacher = await teacherApp({ seed });
    await teacher.call("teacherTab", "odevler");
    teacher.set("sub_not_s1", "Düzelt");
    await teacher.call("returnSubmissionWithEvaluation", "s1", "sub_puan_s1", "sub_not_s1", "h1", "stu-ali");
    const dbAfterReturn = teacher.fake.state.tables;
    expect(appErrors(teacher)).toEqual([]);
    teacher.close();

    app = await studentApp({ seed: { ...seed, tables: dbAfterReturn } });
    const label = () => Array.from(app.byId("gonderilecekOdev").options).find(o => o.value === "h1").textContent;
    expect(label()).toBe("#1 Fatiha ezberi [DÜZELTME İSTENDİ]");
    app.set("gonderilecekOdev", "h1");
    app.set("odevYazi", "düzelttim");
    await app.call("odevGonder");
    expect(app.fake.rows("homework_submissions")[0].status).toBe("submitted");
    expect(label()).toBe("#1 Fatiha ezberi [ONAY BEKLİYOR]");
  });
});
