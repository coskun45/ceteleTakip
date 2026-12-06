// Ödev değerlendirme: yazılı açıklama + fotoğraf / ses / video, değerlendirme geçmişi.
// Asıl güvenlik kuralları supabase/tests/reviews_branding_rls.sql içinde test edilir.
import { describe, it, expect, afterEach } from "vitest";
import { teacherApp, studentApp, appErrors, baseSeed, TEACHER } from "../helpers/fixtures.js";

let app;
afterEach(() => {
  if (app) expect(appErrors(app)).toEqual([]);
  app?.close();
  app = null;
});

const MB = 1024 * 1024;
const seed = (status = "submitted", extra = {}) => baseSeed({ tables: {
  homeworks: [{ id: "h1", student_id: "stu-ali", title: "Fatiha ezberi", description: "Fatiha'yı ezberle", assigned_at: "2026-11-20", due_date: "2026-11-27" }],
  homework_submissions: [{ id: "s1", homework_id: "h1", student_id: "stu-ali", answer_text: "Ezberledim", status, submitted_at: "2026-11-24T10:00:00Z" }],
  ...extra
} });

// jsdom'da gerçek büyük dosya oluşturmadan boyutu taklit eden File.
function fakeFile(app, name, type, size = 1000) {
  const f = new app.window.File(["x"], name, { type });
  Object.defineProperty(f, "size", { value: size });
  return f;
}
async function pick(app, kind, files, scope = "rev_audio_s1") {
  const input = { files, value: "x" };
  await app.call("addReviewMediaFiles", scope, kind, input);
  return input;
}
const rpcCalls = app => app.fake.state.calls.filter(c => c.type === "rpc" && c.fn === "teacher_submit_homework_review");
const uploads = app => app.fake.state.calls.filter(c => c.type === "storage" && c.op === "upload").map(c => c.path);

async function openTeacherHomeworks(opts = {}) {
  app = await teacherApp({ seed: opts.seed || seed() });
  await app.call("teacherTab", "odevler");
  await app.flush();
}

describe("teacher review composer", () => {
  it("shows photo (camera + gallery), video and audio controls in Onay Bekleyen", async () => {
    await openTeacherHomeworks();
    const inputs = app.$$("#teacherMenuHomeworkPendingSection input[type=file]");
    expect(inputs.map(i => [i.accept, i.hasAttribute("capture"), i.multiple])).toEqual([
      ["image/*", true, false], ["image/*", false, true], ["video/*", true, false], ["video/*", false, true]
    ]);
    expect(app.text("teacherMenuHomeworkPendingSection")).toContain("Ses Kaydet");
  });

  it("1: approves with only a written note (no files)", async () => {
    await openTeacherHomeworks();
    app.set("sub_not_s1", "Çok güzel okudun");
    await app.call("approveSubmissionWithEvaluation", "s1", "sub_puan_s1", "sub_not_s1", "h1", "stu-ali");
    const [call] = rpcCalls(app);
    expect(call.args).toMatchObject({ p_submission_id: "s1", p_decision: "approved", p_note: "Çok güzel okudun", p_media: [] });
    expect(app.fake.rows("homework_reviews")).toHaveLength(1);
    expect(app.fake.rows("homework_reviews")[0]).toMatchObject({ teacher_name: "Ayşe Öğretmen", decision: "approved", note: "Çok güzel okudun" });
    expect(app.fake.rows("homework_submissions")[0]).toMatchObject({ status: "reviewed", teacher_note: "Çok güzel okudun" });
    expect(uploads(app)).toEqual([]);
  });

  it("2-5: photos + audio + video + note together in one review, stored under the student's folder", async () => {
    await openTeacherHomeworks();
    await pick(app, "image", [fakeFile(app, "a.jpg", "image/jpeg"), fakeFile(app, "b.png", "image/png")]);
    await pick(app, "video", [fakeFile(app, "klip.mp4", "video/mp4", 8 * 1024)]);
    app.call("getReviewAudioList", "rev_audio_s1").push(new app.window.Blob(["ses"], { type: "audio/mp4" }));
    expect(app.$$("#reviewMediaList_rev_audio_s1 .review-media-item").length).toBe(3);

    app.set("sub_not_s1", "Son ayeti tekrar et");
    app.set("sub_puan_s1", "60");
    await app.call("returnSubmissionWithEvaluation", "s1", "sub_puan_s1", "sub_not_s1", "h1", "stu-ali");

    const [call] = rpcCalls(app);
    const reviewId = call.args.p_review_id;
    expect(reviewId).toMatch(/^[0-9a-f-]{36}$/);
    expect(call.args).toMatchObject({ p_decision: "revision", p_points: 60, p_note: "Son ayeti tekrar et" });
    expect(call.args.p_media.map(m => m.kind)).toEqual(["image", "image", "video", "audio"]);
    for (const m of call.args.p_media) expect(m.path.startsWith(`s/stu-ali/odev_degerlendirme/${reviewId}/`)).toBe(true);
    expect(call.args.p_media.find(m => m.kind === "audio")).toMatchObject({ mime: "audio/mp4" });
    expect(uploads(app)).toHaveLength(4);
    expect(app.fake.rows("homework_review_media")).toHaveLength(4);
    expect(app.fake.rows("homework_submissions")[0].status).toBe("revision_requested");
    // taslak temizlendi
    expect(app.call("getReviewMediaDraft", "rev_audio_s1")).toEqual([]);
    expect(app.call("getReviewAudioList", "rev_audio_s1")).toEqual([]);
    expect(app.text("toastBanner")).toBe("↩️ Ödev düzeltme için öğrenciye geri gönderildi!");
  });

  it("6: works the same for a homework in Düzeltilecekler, and keeps the earlier review", async () => {
    await openTeacherHomeworks();
    await app.call("returnSubmissionWithEvaluation", "s1", "sub_puan_s1", "sub_not_s1", "h1", "stu-ali");
    await app.flush();
    const reviseInputs = app.$$("#teacherMenuHomeworkReviseSection input[type=file]");
    expect(reviseInputs.length).toBe(4);
    expect(app.text("teacherMenuHomeworkReviseSection")).toContain("Değerlendirme geçmişi (1)");

    await pick(app, "image", [fakeFile(app, "duzeltme.jpg", "image/jpeg")]);
    app.set("sub_not_s1", "Şimdi oldu");
    await app.call("approveSubmissionWithEvaluation", "s1", "sub_puan_s1", "sub_not_s1", "h1", "stu-ali");
    await app.flush();
    expect(app.fake.rows("homework_reviews").map(r => r.decision)).toEqual(["revision", "approved"]);
    expect(app.text("teacherMenuHomeworkDoneSection")).toContain("Değerlendirme geçmişi (2)");
  });

  it("HEIC is converted to JPEG before upload when the browser can decode it", async () => {
    await openTeacherHomeworks();
    const jpg = new app.window.File(["jpg"], "IMG_0001.jpg", { type: "image/jpeg" });
    app.window.convertImageToJpeg = async () => jpg;
    await pick(app, "image", [fakeFile(app, "IMG_0001.heic", "image/heic")]);
    expect(app.call("getReviewMediaDraft", "rev_audio_s1").map(d => [d.name, d.type])).toEqual([["IMG_0001.jpg", "image/jpeg"]]);
  });

  it("files picked by extension only get their real MIME type (not image/jpeg for a PNG)", async () => {
    await openTeacherHomeworks();
    await pick(app, "image", [fakeFile(app, "ekran.png", "")]);
    await pick(app, "video", [fakeFile(app, "klip.mov", "")]);
    expect(app.call("getReviewMediaDraft", "rev_audio_s1").map(d => d.type)).toEqual(["image/png", "video/quicktime"]);
  });

  it("the same submission open in the student card AND the Ödevler page: the visible form shows the files", async () => {
    await openTeacherHomeworks();
    await app.call("teacherTab", "ogrenciler");
    await app.call("openStudentActionCard", "stu-ali", "odevler");
    await app.flush();
    await app.call("teacherTab", "odevler");
    await app.flush();
    const lists = app.$$('[id="reviewMediaList_rev_audio_s1"]');
    expect(lists.length).toBe(2); // gizli öğrenci kartı + görünen Ödevler sayfası
    await pick(app, "image", [fakeFile(app, "a.jpg", "image/jpeg")]);
    for (const l of lists) expect(l.querySelectorAll(".review-media-item").length).toBe(1);
    app.call("getReviewAudioList", "rev_audio_s1").push(new app.window.Blob(["s"], { type: "audio/webm" }));
    app.call("renderReviewRecorderUI", "rev_audio_s1");
    for (const l of app.$$('[id="reviewAudioList_rev_audio_s1"]')) expect(l.querySelectorAll("audio").length).toBe(1);
  });

  it("collapsed review history does not fetch file URLs until it is opened", async () => {
    const s = seed("revision_requested", {
      homework_reviews: [{ id: "r1", submission_id: "s1", homework_id: "h1", student_id: "stu-ali", teacher_name: "Ayşe Öğretmen", decision: "revision", note: "x", created_at: "2026-11-24T12:00:00Z" }],
      homework_review_media: [{ id: "m1", review_id: "r1", student_id: "stu-ali", kind: "image", file_path: "s/stu-ali/odev_degerlendirme/r1/foto_1.jpg", file_name: "foto_1.jpg", mime_type: "image/jpeg", sort_order: 0 }]
    });
    await openTeacherHomeworks({ seed: s });
    const signed = () => app.fake.state.calls.filter(c => c.op === "createSignedUrl" && c.path.includes("odev_degerlendirme"));
    expect(signed()).toEqual([]);
    const details = app.$("#teacherMenuHomeworkReviseSection details.review-history");
    details.open = true;
    details.dispatchEvent(new app.window.Event("toggle"));
    await app.flush();
    expect(signed().length).toBe(1);
    expect(details.querySelector("button.media-lazy-img-btn")).not.toBeNull();
  });

  it("review history is read in chunks (many submissions → no oversized URL), paged, newest first", async () => {
    const subs = [], reviews = [];
    for (let i = 0; i < 230; i++) {
      subs.push({ id: `s${i}`, homework_id: "h1", student_id: "stu-ali", answer_text: "x", status: "reviewed", submitted_at: "2026-11-24T10:00:00Z" });
      reviews.push({ id: `r${i}`, submission_id: `s${i}`, homework_id: "h1", student_id: "stu-ali", decision: "approved", created_at: `2026-11-${String(1 + (i % 24)).padStart(2, "0")}T10:00:00Z` });
    }
    reviews.push({ id: "r0-yeni", submission_id: "s0", homework_id: "h1", student_id: "stu-ali", decision: "approved", created_at: "2026-11-30T10:00:00Z" });
    await openTeacherHomeworks({ seed: seed("submitted", { homework_reviews: reviews }) });
    app.fake.state.calls.length = 0;
    const map = await app.call("loadReviewsForSubmissions", subs.map(x => x.id));
    expect(map.size).toBe(230);
    const q = app.fake.queries({ table: "homework_reviews" });
    expect(q.length).toBe(3); // 100 + 100 + 30
    // aynı teslimin değerlendirmeleri en yeni önce gelir
    expect(map.get("s0").map(r => r.id)).toEqual(["r0-yeni", "r0"]);
  });

  it("lets the teacher remove a file before sending", async () => {
    await openTeacherHomeworks();
    await pick(app, "image", [fakeFile(app, "a.jpg", "image/jpeg"), fakeFile(app, "b.jpg", "image/jpeg")]);
    app.$$("#reviewMediaList_rev_audio_s1 .rm-remove")[0].click();
    expect(app.call("getReviewMediaDraft", "rev_audio_s1").map(d => d.name)).toEqual(["b.jpg"]);
  });

  it("rejects wrong types, oversized files and too many files with a clear message", async () => {
    await openTeacherHomeworks();
    await pick(app, "image", [fakeFile(app, "belge.pdf", "application/pdf")]);
    expect(app.text("reviewMediaError_rev_audio_s1")).toContain("bir fotoğraf değil");
    await pick(app, "video", [fakeFile(app, "uzun.mp4", "video/mp4", 72 * MB)]);
    expect(app.text("reviewMediaError_rev_audio_s1")).toBe("Video 50 MB'tan büyük (72 MB): “uzun.mp4”. Daha kısa bir video seçin veya telefonda kaliteyi düşürün.");
    await pick(app, "video", [1, 2, 3, 4].map(i => fakeFile(app, `v${i}.mov`, "video/quicktime")));
    expect(app.text("reviewMediaError_rev_audio_s1")).toBe("En fazla 3 video eklenebilir.");
    expect(app.call("getReviewMediaDraft", "rev_audio_s1").length).toBe(3);
    // HEIC (iPhone) MIME'sız gelse de uzantıdan tanınır; JPG'ye çevrilemeyen tarayıcıda açık bir mesajla reddedilir
    await pick(app, "image", [fakeFile(app, "IMG_0001.HEIC", "")]);
    expect(app.text("reviewMediaError_rev_audio_s1")).toContain("HEIC biçiminde ve bu tarayıcıda JPG'ye çevrilemedi");
    expect(app.call("getReviewMediaDraft", "rev_audio_s1").filter(d => d.kind === "image").length).toBe(0);
  });

  it("upload failure: clear error, already uploaded files removed, nothing saved, draft kept", async () => {
    await openTeacherHomeworks();
    await pick(app, "image", [fakeFile(app, "a.jpg", "image/jpeg"), fakeFile(app, "b.jpg", "image/jpeg")]);
    // ilk dosya yüklenir, ikincisinde bağlantı kopar
    let n = 0;
    const store = app.fake.state;
    const realFrom = app.g("db").storage.from;
    app.g("db").storage.from = bucket => {
      const b = realFrom(bucket);
      const up = b.upload;
      b.upload = (...a) => (++n === 2 ? Promise.resolve({ data: null, error: { message: "Failed to fetch" } }) : up(...a));
      return b;
    };
    await app.call("approveSubmissionWithEvaluation", "s1", "sub_puan_s1", "sub_not_s1", "h1", "stu-ali");
    expect(app.log.alerts[0]).toContain("Yükleme başarısız: b.jpg");
    expect(app.log.alerts[0]).toContain("İnternet bağlantısı");
    expect(Object.keys(store.storage)).toEqual([]);
    expect(rpcCalls(app)).toEqual([]);
    expect(app.fake.rows("homework_submissions")[0].status).toBe("submitted");
    expect(app.call("getReviewMediaDraft", "rev_audio_s1").length).toBe(2);
  });

  it("RPC failure: uploaded files are removed and the draft is kept", async () => {
    await openTeacherHomeworks();
    await pick(app, "video", [fakeFile(app, "klip.mp4", "video/mp4")]);
    app.fake.failNext("rpc:teacher_submit_homework_review", { message: "permission denied", code: "42501" }, "rpc");
    await app.call("approveSubmissionWithEvaluation", "s1", "sub_puan_s1", "sub_not_s1", "h1", "stu-ali");
    expect(app.log.alerts).toEqual(["Onaylanamadı: permission denied"]);
    expect(app.fake.state.storage).toEqual({});
    expect(app.call("getReviewMediaDraft", "rev_audio_s1").length).toBe(1);
    expect(app.fake.rows("homework_reviews")).toEqual([]);
  });

  it("old server without the RPC: photo/video review is refused with an explanation, files cleaned up", async () => {
    await openTeacherHomeworks();
    await pick(app, "image", [fakeFile(app, "a.jpg", "image/jpeg")]);
    app.fake.failNext("rpc:teacher_submit_homework_review", { message: "Could not find the function", code: "PGRST202" }, "rpc");
    await app.call("approveSubmissionWithEvaluation", "s1", "sub_puan_s1", "sub_not_s1", "h1", "stu-ali");
    expect(app.log.alerts[0]).toContain("sunucu güncellemesi gerekiyor");
    expect(app.fake.state.storage).toEqual({});
    expect(app.fake.rows("homework_submissions")[0].status).toBe("submitted");
  });

  it("10: a teacher without access to the student's class cannot review (server refuses)", async () => {
    const s = seed();
    s.tables.teacher_class_access = []; // öğretmenin hiçbir sınıfa yetkisi yok
    app = await teacherApp({ seed: s });
    // Arayüzde görünmez; doğrudan çağrı da sunucuda reddedilir.
    expect(app.$$("#teacherMenuHomeworkPendingSection input[type=file]")).toEqual([]);
    await app.call("approveSubmissionWithEvaluation", "s1", "sub_puan_s1", "sub_not_s1", "h1", "stu-ali");
    expect(app.log.alerts).toEqual(["Onaylanamadı: permission denied"]);
    expect(app.fake.rows("homework_reviews")).toEqual([]);
  });
});

describe("student sees the teacher's review", () => {
  const reviewed = () => {
    const s = seed("revision_requested", {
      homework_reviews: [
        { id: "r1", submission_id: "s1", homework_id: "h1", student_id: "stu-ali", teacher_name: "Ayşe Öğretmen", decision: "revision", points: 60, note: "Son ayeti tekrar et", created_at: "2026-11-24T12:00:00Z" }
      ],
      homework_review_media: [
        { id: "m1", review_id: "r1", student_id: "stu-ali", kind: "image", file_path: "s/stu-ali/odev_degerlendirme/r1/foto_1.jpg", file_name: "foto_1.jpg", mime_type: "image/jpeg", sort_order: 0 },
        { id: "m2", review_id: "r1", student_id: "stu-ali", kind: "audio", file_path: "s/stu-ali/odev_degerlendirme/r1/ses_1.m4a", file_name: "ses_1.m4a", mime_type: "audio/mp4", sort_order: 1 },
        { id: "m3", review_id: "r1", student_id: "stu-ali", kind: "video", file_path: "s/stu-ali/odev_degerlendirme/r1/video_1.mp4", file_name: "video_1.mp4", mime_type: "video/mp4", sort_order: 2 }
      ]
    });
    s.tables.homework_submissions[0].teacher_note = "Son ayeti tekrar et";
    return s;
  };

  it("7-8: note, teacher name, date, photo, audio player and video player (signed URLs)", async () => {
    app = await studentApp({ seed: reviewed() });
    app.call("ogrenciTab", "odev");
    await app.flush();
    const box = app.byId("ogrenciOdevler");
    expect(box.textContent).toContain("Son ayeti tekrar et");
    expect(box.textContent).toContain("Ayşe Öğretmen");
    expect(box.textContent).toContain("Düzeltilecek");
    // görsel otomatik indirilmez: butona basınca gösterilir
    expect(box.querySelector("img.attachment-preview-img")).toBeNull();
    const imgBtn = box.querySelector("button.media-lazy-img-btn");
    expect(imgBtn.getAttribute("data-img-src")).toBe("https://fake.storage/signed/s/stu-ali/odev_degerlendirme/r1/foto_1.jpg");
    imgBtn.click();
    expect(box.querySelector("img.attachment-preview-img").getAttribute("src")).toBe("https://fake.storage/signed/s/stu-ali/odev_degerlendirme/r1/foto_1.jpg");
    expect(box.querySelector("audio").getAttribute("preload")).toBe("none");
    expect(box.querySelector("video").getAttribute("preload")).toBe("none");
    expect(box.querySelector("audio source").getAttribute("src")).toContain("signed/s/stu-ali/odev_degerlendirme/r1/ses_1.m4a");
    expect(box.querySelector("video").getAttribute("src")).toContain("signed/s/stu-ali/odev_degerlendirme/r1/video_1.mp4");
    expect(box.querySelector("video").hasAttribute("playsinline")).toBe(true);
    expect(box.querySelector(".msg-time")).not.toBeNull();
  });

  it("9: resubmitting keeps the earlier review visible", async () => {
    app = await studentApp({ seed: reviewed() });
    app.call("ogrenciTab", "odev");
    await app.flush();
    app.set("gonderilecekOdev", "h1");
    app.set("odevYazi", "düzelttim");
    await app.call("odevGonder");
    await app.flush();
    expect(app.fake.rows("homework_submissions")[0].status).toBe("submitted");
    expect(app.fake.rows("homework_reviews")).toHaveLength(1);
    const text = app.text("ogrenciOdevler");
    expect(text).toContain("Öğretmen değerlendirmeleri (1)");
    expect(text).toContain("Son ayeti tekrar et");
  });

  it("only reads reviews of its own submissions", async () => {
    app = await studentApp({ seed: reviewed() });
    app.call("ogrenciTab", "odev");
    await app.flush();
    const q = app.fake.queries({ table: "homework_reviews" });
    expect(q.length).toBeGreaterThan(0);
    expect(JSON.stringify(q[q.length - 1].filters)).toContain("s1");
  });
});
