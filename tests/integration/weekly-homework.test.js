// Haftalık ödev takibi (öğretmen + öğrenci). Numaralar kabul kriterlerine karşılık gelir.
// Asıl güvenlik kuralları (RLS / RPC yetkileri) supabase/tests/weekly_homework_rls.sql içinde test edilir;
// buradaki sahte arka uç öğretmen için sınıf bazlı görünürlüğü taklit eder.
import { describe, it, expect, afterEach } from "vitest";
import { loadApp } from "../helpers/loadApp.js";
import {
  teacherApp, studentApp, appErrors, weeklySeed, loginViaForm,
  TEACHER, MAIN_TEACHER, STUDENT_USER, STUDENT_USER_2
} from "../helpers/fixtures.js";

let app;
afterEach(() => {
  if (app) expect(appErrors(app)).toEqual([]);
  app?.close();
  app = null;
});

const W1 = "2026-11-23";
const W2 = "2026-11-16";

const weeks = (rootId = "weeklyHwWeeks") => app.$$(`#${rootId} > .weekly-week`);
const week = (wk, rootId = "weeklyHwWeeks") => app.$(`#${rootId} > .weekly-week[data-week="${wk}"]`);
const weekBody = (wk, rootId) => week(wk, rootId).querySelector(".weekly-week-body");
const item = (aid) => app.$(`#weeklyHwWeeks .weekly-hw-item[data-assignment-id="${aid}"]`);
const itemTitles = (wk, rootId) => Array.from(weekBody(wk, rootId).querySelectorAll(".weekly-hw-item-title"))
  .map(e => e.textContent.trim());
const rowsOf = (aid) => Array.from(item(aid).querySelectorAll(".weekly-hw-row"))
  .map(tr => [tr.querySelector(".weekly-hw-name").textContent.trim(), tr.dataset.status]);
const visibleRows = (aid) => Array.from(item(aid).querySelectorAll(".weekly-hw-row"))
  .filter(tr => !tr.hidden).map(tr => tr.querySelector(".weekly-hw-name").textContent.trim());
const rpc = (fn) => app.fake.state.calls.filter(c => c.type === "rpc" && c.fn === fn);

async function click(el) {
  el.click();
  await app.flush();
}
async function openWeek(wk, rootId) {
  const sec = week(wk, rootId);
  if (sec.querySelector(".weekly-week-body").hidden) await click(sec.querySelector(".weekly-week-btn"));
}
async function openItem(aid) {
  const it = item(aid);
  if (it.querySelector(".weekly-hw-item-body").hidden) await click(it.querySelector(".weekly-hw-item-btn"));
}
async function openTeacherWeekly(opts = {}) {
  app = await teacherApp({ seed: opts.seed || weeklySeed(), user: opts.user });
  await app.call("teacherTab", "haftalikodev");
  await app.flush();
}
async function openStudentWeekly(user = STUDENT_USER, seed = weeklySeed()) {
  app = await studentApp({ seed, user });
  app.call("ogrenciTab", "haftalikodev");
  await app.flush();
}

describe("öğretmen: haftalık ödev listesi", () => {
  it("2-4: haftalar en yeni üstte, ilk açılışta kapalı; başlıkta ödev ve öğrenci sayısı", async () => {
    await openTeacherWeekly();
    expect(app.visible("haftalikOdevBolumu")).toBe(true);
    expect(weeks().map(w => w.dataset.week)).toEqual([W1, W2]);
    expect(weeks().map(w => w.querySelector(".weekly-week-title").textContent)).toEqual(["23.11.2026 – 29.11.2026", "16.11.2026 – 22.11.2026"]);
    expect(week(W1).querySelector(".weekly-week-meta").textContent).toBe("2 ödev · 2 öğrenci");
    expect(week(W2).querySelector(".weekly-week-meta").textContent).toBe("1 ödev · 2 öğrenci");
    expect(weeks().every(w => w.querySelector(".weekly-week-body").hidden)).toBe(true);
    expect(weeks().every(w => w.querySelector(".weekly-week-btn").getAttribute("aria-expanded") === "false")).toBe(true);
  });

  it("3,5: haftaya basınca ödev başlıkları açılır, tekrar basınca kapanır; aynı anda tek hafta açık", async () => {
    await openTeacherWeekly();
    await click(week(W1).querySelector(".weekly-week-btn"));
    expect(weekBody(W1).hidden).toBe(false);
    expect(itemTitles(W1)).toEqual(["📘 Yasin Suresi Ezberi", "📘 Hadis Ezberi"]);
    await click(week(W2).querySelector(".weekly-week-btn"));
    expect(weekBody(W1).hidden).toBe(true);
    expect(weekBody(W2).hidden).toBe(false);
    expect(week(W2).querySelector(".weekly-week-btn").getAttribute("aria-expanded")).toBe("true");
    await click(week(W2).querySelector(".weekly-week-btn"));
    expect(weeks().every(w => w.querySelector(".weekly-week-body").hidden)).toBe(true);
  });

  it("6-8,17: ödev başlığına basınca sınıftaki bütün öğrenciler ve doğru sayılar görünür", async () => {
    await openTeacherWeekly();
    await openWeek(W1);
    expect(item("wa-yasin").querySelector(".weekly-hw-item-body").hidden).toBe(true);
    await openItem("wa-yasin");
    expect(rowsOf("wa-yasin")).toEqual([["Ali Yılmaz", "approved"], ["Ayşe Kaya", "missing"]]);
    const yasin = item("wa-yasin").textContent;
    expect(yasin).toContain("🟢 Onaylandı");
    expect(yasin).toContain("🔴 Yapmadı");
    const summary = item("wa-yasin").querySelector(".weekly-hw-summary").textContent;
    expect(summary).toContain("Toplam öğrenci: 2");
    expect(summary).toContain("Yapan (onaylı): 1");
    expect(summary).toContain("Yapmayan: 1");

    await openItem("wa-hadis");
    expect(rowsOf("wa-hadis")).toEqual([["Ali Yılmaz", "revise"], ["Ayşe Kaya", "resubmitted"]]);
    expect(item("wa-hadis").textContent).toContain("🟠 Düzeltilecek");
    expect(item("wa-hadis").textContent).toContain("🔵 Tekrar gönderildi");
    expect(item("wa-hadis").querySelector(".weekly-hw-summary").textContent).toContain("Yapan (onaylı): 0");

    await openWeek(W2);
    await openItem("wa-kitap");
    expect(rowsOf("wa-kitap")).toEqual([["Ali Yılmaz", "pending"], ["Ayşe Kaya", "missing"]]);
    expect(item("wa-kitap").textContent).toContain("🟡 Onay bekliyor");
  });

  it("4: duruma göre filtreleme (onaylanan, yapmayan, onay bekleyen, düzeltilecek)", async () => {
    await openTeacherWeekly();
    await openWeek(W1);
    await openItem("wa-yasin");
    const f = key => item("wa-yasin").querySelector(`.weekly-hw-filter[data-filter="${key}"]`);
    await click(f("approved"));
    expect(visibleRows("wa-yasin")).toEqual(["Ali Yılmaz"]);
    expect(f("approved").getAttribute("aria-pressed")).toBe("true");
    await click(f("missing"));
    expect(visibleRows("wa-yasin")).toEqual(["Ayşe Kaya"]);
    await click(f("pending"));
    expect(visibleRows("wa-yasin")).toEqual([]);
    expect(item("wa-yasin").querySelector(".weekly-hw-filter-empty").hidden).toBe(false);
    await click(f("all"));
    expect(visibleRows("wa-yasin")).toEqual(["Ali Yılmaz", "Ayşe Kaya"]);

    await openItem("wa-hadis");
    await click(item("wa-hadis").querySelector('.weekly-hw-filter[data-filter="revise"]'));
    expect(visibleRows("wa-hadis")).toEqual(["Ali Yılmaz"]);
  });

  it("14: öğretmen yetkili olmadığı sınıfın ödevini ve öğrencisini görmez", async () => {
    await openTeacherWeekly();
    await openWeek(W1);
    const text = app.text("weeklyHwWeeks");
    expect(text).not.toContain("Matematik");
    expect(text).not.toContain("Veli");
    expect(app.$$('#weeklyHwClassList input[name="weeklyHwClass"]').map(i => i.value)).toEqual(["cls-5a"]);
  });

  it("yönetici bütün sınıfları görür; aktif sınıf filtresi uygulanır", async () => {
    await openTeacherWeekly({ user: MAIN_TEACHER });
    await openWeek(W1);
    expect(itemTitles(W1)).toEqual(["📘 Yasin Suresi Ezberi", "📘 Hadis Ezberi", "📘 Matematik Çalışması"]);
    expect(week(W1).querySelector(".weekly-week-meta").textContent).toBe("3 ödev · 3 öğrenci");
    app.setVar("seciliSinifId", "cls-6b");
    app.call("renderWeeklyHomeworkWeeks");
    expect(weeks().map(w => w.dataset.week)).toEqual([W1]);
    await openWeek(W1);
    expect(itemTitles(W1)).toEqual(["📘 Matematik Çalışması"]);
  });

  it("veritabanı güncellemesi yoksa anlaşılır mesaj gösterir", async () => {
    app = await teacherApp({ seed: weeklySeed() });
    app.fake.failNext("homework_assignments", { message: 'relation "public.homework_assignments" does not exist' });
    await app.call("teacherTab", "haftalikodev");
    await app.flush();
    expect(app.text("weeklyHwWeeks")).toContain("20261209");
  });
});

describe("öğretmen: haftalık ödev oluşturma", () => {
  it("1-2: başlık, açıklama, hafta, son teslim ve sınıf ile ödev oluşturur; doğru hafta altında görünür", async () => {
    await openTeacherWeekly();
    expect(app.byId("weeklyHwWeekLabel").textContent).toBe("Hafta: 23.11.2026 – 29.11.2026");
    expect(app.byId("weeklyHwDueDate").value).toBe("2026-11-29");
    expect(app.$('#weeklyHwClassList input[value="cls-5a"]').checked).toBe(true);
    app.set("weeklyHwTitle", "Kuran Okuma");
    app.set("weeklyHwDetail", "Her gün 2 sayfa");
    app.set("weeklyHwWeek", "2026-12-02");
    expect(app.byId("weeklyHwWeekLabel").textContent).toBe("Hafta: 30.11.2026 – 06.12.2026");
    expect(app.byId("weeklyHwDueDate").value).toBe("2026-12-06");
    await app.call("createWeeklyHomework");
    await app.flush();

    const [call] = rpc("teacher_create_weekly_homework");
    expect(call.args).toMatchObject({
      p_title: "Kuran Okuma", p_description: "Her gün 2 sayfa", p_week_start: "2026-11-30",
      p_due_date: "2026-12-06", p_class_ids: ["cls-5a"], p_file_path: null
    });
    expect(call.args.p_request_id).toMatch(/^[0-9a-f-]{36}$/);
    const a = app.fake.rows("homework_assignments").find(x => x.title === "Kuran Okuma");
    const rows = app.fake.rows("homeworks").filter(h => h.assignment_id === a.id);
    expect(rows.map(r => r.student_id).sort()).toEqual(["stu-ali", "stu-ayse"]);
    expect(app.byId("weeklyHwMsg").textContent).toContain("30.11.2026 – 06.12.2026");
    expect(app.byId("weeklyHwTitle").value).toBe("");

    expect(weeks().map(w => w.dataset.week)).toEqual(["2026-11-30", W1, W2]);
    expect(weekBody("2026-11-30").hidden).toBe(false); // yeni oluşturulan haftanın içeriği açık gelir
    expect(itemTitles("2026-11-30")).toEqual(["📘 Kuran Okuma"]);
    expect(week("2026-11-30").querySelector(".weekly-week-meta").textContent).toBe("1 ödev · 2 öğrenci");
    await openItem(a.id);
    expect(rowsOf(a.id)).toEqual([["Ali Yılmaz", "missing"], ["Ayşe Kaya", "missing"]]);
  });

  it("aynı hafta birden fazla ödev; aynı başlık ikinci kez oluşturulmaz", async () => {
    await openTeacherWeekly();
    app.set("weeklyHwTitle", "  yasin suresi   ezberi ");
    await app.call("createWeeklyHomework");
    expect(rpc("teacher_create_weekly_homework")).toHaveLength(0);
    expect(app.byId("weeklyHwMsg").textContent).toContain("aynı başlıklı ödev zaten verilmiş");

    app.set("weeklyHwTitle", "Namaz Takibi");
    await app.call("createWeeklyHomework");
    await app.flush();
    await openWeek(W1);
    expect(itemTitles(W1)).toEqual(["📘 Yasin Suresi Ezberi", "📘 Hadis Ezberi", "📘 Namaz Takibi"]);
  });

  it("çift tıklama tek ödev oluşturur", async () => {
    await openTeacherWeekly();
    app.set("weeklyHwTitle", "Siyer Okuma");
    await Promise.all([app.call("createWeeklyHomework"), app.call("createWeeklyHomework")]);
    await app.flush();
    expect(rpc("teacher_create_weekly_homework")).toHaveLength(1);
    expect(app.fake.rows("homework_assignments").filter(a => a.title === "Siyer Okuma")).toHaveLength(1);
  });

  it("eksik bilgide kaydetmez (başlık, sınıf, son teslim)", async () => {
    await openTeacherWeekly();
    await app.call("createWeeklyHomework");
    expect(app.byId("weeklyHwMsg").textContent).toContain("başlığı");
    app.set("weeklyHwTitle", "Bir ödev");
    app.$('#weeklyHwClassList input[value="cls-5a"]').checked = false;
    await app.call("createWeeklyHomework");
    expect(app.byId("weeklyHwMsg").textContent).toContain("en az bir sınıf");
    app.$('#weeklyHwClassList input[value="cls-5a"]').checked = true;
    app.set("weeklyHwDueDate", "2026-11-20");
    await app.call("createWeeklyHomework");
    expect(app.byId("weeklyHwMsg").textContent).toContain("Son teslim");
    expect(rpc("teacher_create_weekly_homework")).toHaveLength(0);
  });

  it("dosya ekli ödev: dosya sınıf klasörüne yüklenir, öğrenci satırlarına bağlanır", async () => {
    await openTeacherWeekly();
    app.set("weeklyHwTitle", "Tecvid Çalışması");
    const file = new app.window.File(["pdf"], "tecvid.pdf", { type: "application/pdf" });
    Object.defineProperty(app.byId("weeklyHwFile"), "files", { value: [file], configurable: true });
    await app.call("createWeeklyHomework");
    await app.flush();
    const [call] = rpc("teacher_create_weekly_homework");
    expect(call.args.p_file_path).toMatch(/^c\/cls-5a\/odevler_ogretmen\/.*tecvid\.pdf$/);
    expect(call.args.p_file_name).toBe("tecvid.pdf");
    const rows = app.fake.rows("homeworks").filter(h => h.title === "Tecvid Çalışması");
    expect(rows.every(r => r.file_path === call.args.p_file_path)).toBe(true);
  });

  it("bağlantı hatasında (sunucu kaydetmiş olabilir) dosyalar silinmez; tekrar denemede aynı istek kimliği tek ödev verir", async () => {
    await openTeacherWeekly();
    app.set("weeklyHwTitle", "Ağ Hatası Ödevi");
    const file = new app.window.File(["pdf"], "a.pdf", { type: "application/pdf" });
    Object.defineProperty(app.byId("weeklyHwFile"), "files", { value: [file], configurable: true });
    const fake = app.fake;
    let first = true;
    fake.state.rpcHandlers.teacher_create_weekly_homework = (args, st, uid) => {
      const res = fake.defaultRpc.teacher_create_weekly_homework(args, st, uid); // sunucu kaydeder...
      if (first) { first = false; return { data: null, error: { message: "TypeError: Failed to fetch" } }; } // ...yanıt kaybolur
      return res;
    };
    await app.call("createWeeklyHomework");
    await app.flush();
    expect(app.byId("weeklyHwMsg").textContent).toContain("tekrar");
    expect(fake.state.calls.some(c => c.type === "storage" && c.op === "remove")).toBe(false);
    expect(app.byId("weeklyHwTitle").value).toBe("Ağ Hatası Ödevi");

    await app.call("createWeeklyHomework");
    await app.flush();
    const calls = rpc("teacher_create_weekly_homework");
    expect(calls).toHaveLength(2);
    expect(calls[1].args.p_request_id).toBe(calls[0].args.p_request_id);
    expect(calls[1].args.p_file_path).toBe(calls[0].args.p_file_path);
    expect(fake.state.calls.filter(c => c.type === "storage" && c.op === "upload")).toHaveLength(1);
    expect(fake.rows("homework_assignments").filter(a => a.title === "Ağ Hatası Ödevi")).toHaveLength(1);
    expect(app.byId("weeklyHwMsg").textContent).toContain("✅");
  });

  it("çok uzun açıklama sunucuya gönderilmeden reddedilir", async () => {
    await openTeacherWeekly();
    app.set("weeklyHwTitle", "Uzun");
    app.set("weeklyHwDetail", "x".repeat(15001));
    await app.call("createWeeklyHomework");
    expect(app.byId("weeklyHwMsg").textContent).toContain("en fazla");
    expect(rpc("teacher_create_weekly_homework")).toHaveLength(0);
  });

  it("sunucu reddederse yüklenen dosya geri silinir ve hata gösterilir", async () => {
    await openTeacherWeekly();
    app.set("weeklyHwTitle", "Reddedilecek");
    const file = new app.window.File(["x"], "a.pdf", { type: "application/pdf" });
    Object.defineProperty(app.byId("weeklyHwFile"), "files", { value: [file], configurable: true });
    app.fake.failNext("rpc:teacher_create_weekly_homework", { message: "Bu sınıfa ödev verme yetkiniz yok.", code: "42501" }, "rpc");
    await app.call("createWeeklyHomework");
    await app.flush();
    expect(app.byId("weeklyHwMsg").textContent).toContain("yetkiniz yok");
    expect(app.fake.state.calls.some(c => c.type === "storage" && c.op === "remove")).toBe(true);
  });
});

describe("öğretmen: geç katılan öğrenci, arşiv, kalıcılık", () => {
  it("ödevden sonra sınıfa katılan öğrenci 'Atanmadı' görünür; 'Eksiklere de ver' ile atanır", async () => {
    const seed = weeklySeed();
    seed.tables.students.push({ id: "stu-yeni", user_id: null, full_name: "Zeynep Yeni", grade: 5, quran_level: "Elif Ba" });
    seed.tables.class_students.push({ id: "cs-9", class_id: "cls-5a", student_id: "stu-yeni" });
    await openTeacherWeekly({ seed });
    await openWeek(W1);
    await openItem("wa-yasin");
    expect(rowsOf("wa-yasin")).toEqual([["Ali Yılmaz", "approved"], ["Ayşe Kaya", "missing"], ["Zeynep Yeni", "unassigned"]]);
    expect(item("wa-yasin").querySelector(".weekly-hw-summary").textContent).toContain("Toplam öğrenci: 2");
    const btn = item("wa-yasin").querySelector('[data-action="assign-missing"]');
    expect(btn.textContent).toContain("Eksiklere de ver (1)");
    await click(btn);
    await app.flush();
    expect(rpc("teacher_assign_weekly_homework_missing")[0].args).toEqual({ p_assignment_id: "wa-yasin" });
    // Yeniden yüklemede hafta ve ödev açık kalır.
    expect(weekBody(W1).hidden).toBe(false);
    expect(rowsOf("wa-yasin")).toEqual([["Ali Yılmaz", "approved"], ["Ayşe Kaya", "missing"], ["Zeynep Yeni", "missing"]]);
    expect(item("wa-yasin").querySelector('[data-action="assign-missing"]')).toBeNull();
  });

  it("15: arşivleme kayıtları silmez; arşivlenenler isteğe bağlı görünür", async () => {
    await openTeacherWeekly();
    const before = app.fake.rows("homeworks").length;
    await openWeek(W2);
    await openItem("wa-kitap");
    await click(item("wa-kitap").querySelector('[data-action="archive"]'));
    await app.flush();
    expect(app.log.confirms.at(-1)).toContain("silinmez");
    expect(rpc("teacher_set_weekly_homework_archived")[0].args).toEqual({ p_assignment_id: "wa-kitap", p_archived: true });
    expect(weeks().map(w => w.dataset.week)).toEqual([W1]);
    expect(app.fake.rows("homeworks").length).toBe(before);
    expect(app.fake.rows("homework_submissions").some(s => s.id === "sub-kitap-ali")).toBe(true);

    app.set("weeklyHwShowArchived", true);
    expect(weeks().map(w => w.dataset.week)).toEqual([W1, W2]);
    await openWeek(W2);
    expect(item("wa-kitap").classList.contains("is-archived")).toBe(true);
    expect(item("wa-kitap").textContent).toContain("Arşivlendi");
    await openItem("wa-kitap");
    await click(item("wa-kitap").querySelector('[data-action="unarchive"]'));
    await app.flush();
    expect(app.fake.rows("homework_assignments").find(a => a.id === "wa-kitap").archived_at).toBeNull();
  });

  it("eski ödev listesinde haftalık ödev silinemez (etiket gösterilir); eski ödev silinebilir", async () => {
    app = await teacherApp({ seed: weeklySeed() });
    await app.call("teacherTab", "odevler");
    await app.flush();
    const text = app.text("odevlerBolumu");
    expect(text).toContain("Haftalık takipte");
    const deleteButtons = app.$$('#odevlerBolumu button.danger').map(b => b.getAttribute("onclick"));
    expect(deleteButtons.some(o => o.includes("h-eski"))).toBe(true);
    expect(deleteButtons.some(o => o.includes("wh-"))).toBe(false);
    // Sunucu (tetikleyici) da reddeder.
    const { error } = await app.g("db").from("homeworks").delete().eq("id", "wh-yasin-ayse");
    expect(error.code).toBe("42501");
  });

  it("yönetici haftalık ödeve bağlı kaydı silebilir (sunucu da izin verir)", async () => {
    app = await teacherApp({ seed: weeklySeed(), user: MAIN_TEACHER });
    await app.call("teacherTab", "odevler");
    await app.flush();
    const onclicks = app.$$('#odevlerBolumu button.danger').map(b => b.getAttribute("onclick"));
    expect(onclicks.some(o => o.includes("wh-yasin-ayse"))).toBe(true);
  });

  it("yönetici 'Ödevleri sıfırla' haftalık ödevleri de siler (yarım kalmaz)", async () => {
    app = await teacherApp({ seed: weeklySeed(), user: MAIN_TEACHER });
    await app.call("resetTracking", "homeworks");
    await app.flush();
    expect(app.fake.rows("homeworks")).toHaveLength(0);
    expect(app.fake.rows("homework_assignments")).toHaveLength(0);
    expect(app.fake.rows("homework_assignment_classes")).toHaveLength(0);
    await app.call("teacherTab", "haftalikodev");
    await app.flush();
    expect(app.text("weeklyHwWeeks")).toContain("Henüz haftalık ödev yok");
    expect(app.$('[data-action="assign-missing"]')).toBeNull();
  });

  it("16: sayfa yenilenip yeniden giriş yapılınca kayıtlar kaybolmaz", async () => {
    await openTeacherWeekly();
    app.set("weeklyHwTitle", "Kalıcı Ödev");
    await app.call("createWeeklyHomework");
    await app.flush();
    const tables = JSON.parse(JSON.stringify(app.fake.state.tables));
    app.close();

    app = await loadApp({ seed: { ...weeklySeed(), tables } });
    await loginViaForm(app, { type: "ogretmen", email: TEACHER.email, password: TEACHER.password });
    await app.call("teacherTab", "haftalikodev");
    await app.flush();
    await openWeek(W1);
    expect(itemTitles(W1)).toContain("📘 Kalıcı Ödev");
    expect(weeks().map(w => w.dataset.week)).toEqual([W1, W2]);
  });
});

describe("öğrenci: Haftalık Ödevlerim", () => {
  it("12-13: öğrenci yalnızca kendi ödevlerini ve durumlarını görür; haftalar kapalı başlar", async () => {
    await openStudentWeekly();
    expect(app.visible("ogrHaftalikOdevKart")).toBe(true);
    const root = "ogrenciHaftalikOdevler";
    expect(weeks(root).map(w => w.dataset.week)).toEqual([W1, W2]);
    expect(weeks(root).every(w => w.querySelector(".weekly-week-body").hidden)).toBe(true);
    await openWeek(W1, root);
    const titles = Array.from(weekBody(W1, root).querySelectorAll(".weekly-hw-item-btn")).map(b => b.textContent.trim());
    expect(titles).toEqual(["📘 Yasin Suresi Ezberi🟢 Onaylandı", "📘 Hadis Ezberi🟠 Düzeltilecek"]);
    await openWeek(W2, root);
    expect(weekBody(W1, root).hidden).toBe(true);
    expect(weekBody(W2, root).textContent).toContain("🟡 Onay bekliyor");
    const text = app.text(root);
    for (const forbidden of ["Ayşe Kaya", "Veli", "Matematik", "Gizli cevap", "Eski Ödev"]) expect(text).not.toContain(forbidden);
    // Haftalık ödev sorguları yalnızca kendi kaydıyla sınırlıdır.
    const weeklyQueries = app.fake.state.calls.filter(c => c.type === "query" &&
      ["homeworks", "homework_submissions"].includes(c.table) &&
      c.filters.some(f => f[0] === "not" && f[1] === "assignment_id"));
    expect(weeklyQueries.length).toBeGreaterThan(0);
    expect(weeklyQueries.every(c => c.filters.some(f => f[0] === "eq" && f[1] === "student_id" && f[2] === "stu-ali"))).toBe(true);
  });

  it("gönderimler okunamazsa yanlış 'Yapılmadı' yerine hata gösterilir", async () => {
    app = await studentApp({ seed: weeklySeed() });
    app.fake.failNext("homework_submissions", "network error", "select");
    app.call("ogrenciTab", "haftalikodev");
    await app.flush();
    const text = app.text("ogrenciHaftalikOdevler");
    expect(text).toContain("yüklenemedi");
    expect(text).not.toContain("Yapılmadı");
  });

  it("öğrenci değerlendirmeyi ve düzeltme açıklamasını görür; 'Tekrar Gönder' mevcut gönderim formunu açar", async () => {
    await openStudentWeekly();
    const root = "ogrenciHaftalikOdevler";
    await openWeek(W1, root);
    const hadis = app.$(`#${root} .weekly-hw-item[data-homework-id="wh-hadis-ali"]`);
    await click(hadis.querySelector(".weekly-hw-item-btn"));
    expect(hadis.textContent).toContain("Son hadisi tekrar et");
    const btn = hadis.querySelector(".weekly-hw-submit-btn");
    expect(btn.textContent).toContain("Düzeltip Tekrar Gönder");
    await click(btn);
    expect(app.visible("ogrOdevGonderKart")).toBe(true);
    expect(app.byId("gonderilecekOdev").value).toBe("wh-hadis-ali");

    const yasin = app.$(`#${root} .weekly-hw-item[data-homework-id="wh-yasin-ali"]`);
    await click(yasin.querySelector(".weekly-hw-item-btn"));
    expect(yasin.textContent).toContain("Aferin");
    expect(yasin.querySelector(".weekly-hw-submit-btn")).toBeNull();
  });

  it("9: öğrenci gönderince durum 'Onay bekliyor' olur (gönderim ≠ onay)", async () => {
    await openStudentWeekly(STUDENT_USER_2);
    const root = "ogrenciHaftalikOdevler";
    await openWeek(W1, root);
    const yasin = app.$(`#${root} .weekly-hw-item[data-homework-id="wh-yasin-ayse"]`);
    expect(yasin.dataset.status).toBe("missing");
    expect(yasin.textContent).toContain("🔴 Yapılmadı");
    await click(yasin.querySelector(".weekly-hw-item-btn"));
    await click(yasin.querySelector(".weekly-hw-submit-btn"));
    expect(app.byId("gonderilecekOdev").value).toBe("wh-yasin-ayse");
    app.set("odevYazi", "Ezberledim hocam");
    await app.call("odevGonder");
    await app.flush();
    expect(app.text("gonderiMesaj")).toContain("✅");

    app.call("ogrenciTab", "haftalikodev");
    await app.flush();
    await openWeek(W1, root);
    expect(app.$(`#${root} .weekly-hw-item[data-homework-id="wh-yasin-ayse"]`).dataset.status).toBe("pending");
  });
});

describe("öğretmen değerlendirmesi durumu günceller", () => {
  it("10-11: onay → Onaylandı, düzeltme → Düzeltilecek; tekrar gönderim → Tekrar gönderildi", async () => {
    app = await teacherApp({ seed: weeklySeed() });
    await app.call("teacherTab", "odevler");
    await app.flush();
    app.set("sub_not_sub-kitap-ali", "Güzel");
    await app.call("approveSubmissionWithEvaluation", "sub-kitap-ali", "sub_puan_sub-kitap-ali", "sub_not_sub-kitap-ali", "wh-kitap-ali", "stu-ali");
    app.set("sub_not_sub-hadis-ayse", "Bir daha");
    await app.call("returnSubmissionWithEvaluation", "sub-hadis-ayse", "sub_puan_sub-hadis-ayse", "sub_not_sub-hadis-ayse", "wh-hadis-ayse", "stu-ayse");
    await app.flush();

    await app.call("teacherTab", "haftalikodev");
    await app.flush();
    await openWeek(W2);
    await openItem("wa-kitap");
    expect(rowsOf("wa-kitap")).toEqual([["Ali Yılmaz", "approved"], ["Ayşe Kaya", "missing"]]);
    await openWeek(W1);
    await openItem("wa-hadis");
    expect(rowsOf("wa-hadis")).toEqual([["Ali Yılmaz", "revise"], ["Ayşe Kaya", "revise"]]);

    // Öğrenci düzeltip tekrar gönderir (mevcut teslim satırı güncellenir, değerlendirme geçmişi kalır).
    Object.assign(app.fake.rows("homework_submissions").find(s => s.id === "sub-hadis-ayse"),
      { status: "submitted", submitted_at: "2026-11-25T09:30:00Z" });
    await app.call("loadWeeklyHomeworks");
    await app.flush();
    expect(rowsOf("wa-hadis")).toEqual([["Ali Yılmaz", "revise"], ["Ayşe Kaya", "resubmitted"]]);
  });
});
