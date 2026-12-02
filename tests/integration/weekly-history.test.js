// Teacher "Haftalık Çetele Geçmişi": Raporlar (Tüm Sınıf / Öğrenci Seç) + student card > Hedefler,
// sharing one calculation with the student's "Gelişimim" weekly table.
// Fixed now: Wed 2026-11-25 → current week 2026-11-23..29
import { describe, it, expect, afterEach } from "vitest";
import { teacherApp, studentApp, appErrors, baseSeed, TEACHER } from "../helpers/fixtures.js";

let app;
afterEach(() => {
  if (app) expect(appErrors(app)).toEqual([]);
  app?.close();
  app = null;
});

const seed = (extra = {}) => baseSeed({ tables: {
  daily_activity_logs: [
    { id: "l1", student_id: "stu-ali", activity_key: "kuran", amount: 4, activity_date: "2026-11-23" },
    { id: "l2", student_id: "stu-ali", activity_key: "namaz", amount: 5, activity_date: "2026-11-23" },
    { id: "l3", student_id: "stu-ali", activity_key: "kuran", amount: 3, activity_date: "2026-11-09" },
    { id: "l4", student_id: "stu-ayse", activity_key: "kuran", amount: 6, activity_date: "2026-11-16" }
  ],
  student_activity_targets: [
    { id: "t1", student_id: "stu-ali", activity_key: "kuran", weekly_target: 8 },
    { id: "t2", student_id: "stu-ayse", activity_key: "kuran", weekly_target: 6 }
  ],
  student_weekly_target_snapshots: [
    // When the 09.11 week was recorded, Ali's target was 3 (since changed to 8)
    { id: 1, student_id: "stu-ali", week_start: "2026-11-09", activity_key: "kuran", weekly_target: 3 }
  ],
  homework_submissions: [
    { id: "s1", homework_id: "h1", student_id: "stu-ali", status: "reviewed", teacher_points: 3, submitted_at: "2026-11-24T09:00:00Z" }
  ],
  memory_records: [
    { id: "n1", student_id: "stu-ali", title: "Güzel okuma", content: "", points: 2, created_at: "2026-11-24T10:00:00Z" }
  ],
  ...extra
} });

const accordions = sel => app.$$(`${sel} > .sub-accordion-card`);
const isOpen = card => card.querySelector(":scope > .sub-accordion-body").style.display !== "none";
const clickHeader = async card => {
  card.querySelector(":scope > .sub-accordion-btn").click();
  await app.flush();
};
const bodyText = card => card.querySelector(":scope > .sub-accordion-body").textContent.trim();

async function openReports(opts = {}) {
  app = await teacherApp({ seed: seed(), ...opts });
  await app.call("teacherTab", "raporlar");
  await app.flush();
}

describe("Raporlar > Haftalık Çetele Geçmişi > Tüm Sınıf", () => {
  it("lists every week of the class newest first, all closed, with entry counts", async () => {
    await openReports();
    expect(app.visible("whClassPane")).toBe(true);
    const weeks = accordions("#teacherClassWeeklyHistory");
    expect(weeks.map(w => w.dataset.week)).toEqual(["2026-11-23", "2026-11-16", "2026-11-09"]);
    expect(weeks.every(w => !isOpen(w))).toBe(true);
    const t = app.text("teacherClassWeeklyHistory");
    expect(t).toContain("23.11.2026 – 29.11.2026");
    expect(weeks[0].textContent).toContain("1/2 öğrenci kayıt girdi");
    expect(weeks[1].textContent).toContain("1/2 öğrenci kayıt girdi");
  });

  it("week → students → the student's detail for that week", async () => {
    await openReports();
    const [thisWeek] = accordions("#teacherClassWeeklyHistory");
    await clickHeader(thisWeek);
    expect(isOpen(thisWeek)).toBe(true);
    const students = app.$$('#teacherClassWeeklyHistory [data-week="2026-11-23"] .weekly-history-students > .sub-accordion-card');
    expect(students.map(s => s.dataset.sid)).toEqual(["stu-ali", "stu-ayse"]);
    expect(students.every(s => !isOpen(s))).toBe(true);
    expect(students[1].textContent).toContain("Kayıt yok");

    await clickHeader(students[0]);
    const detail = bodyText(students[0]);
    expect(detail).toContain("Haftalık Başarı Yüzdesi: %50 · Toplam Puan: 18 (Çetele: 13, Ödev: +3, Not: +2)");
    expect(detail).toContain("Kur'an Okuma: 4 sayfa (8 puan) · Hedef: 4/8 (%50)");
    expect(detail).toContain("Namaz: 5 vakit (5 puan)");
    expect(detail).not.toContain("Düzenle");
  });

  it("past weeks use that week's target snapshot, not today's target", async () => {
    await openReports();
    const old = app.$('#teacherClassWeeklyHistory [data-week="2026-11-09"]');
    await clickHeader(old);
    const ali = old.querySelector('[data-sid="stu-ali"]');
    await clickHeader(ali);
    expect(bodyText(ali)).toContain("Hedef: 3/3 (%100)");
  });

  it("follows the active class filter", async () => {
    app = await teacherApp({ seed: seed({
      teacher_classes: [
        { id: "cls-5a", teacher_id: TEACHER.id, name: "5-A", created_at: "2026-01-01" },
        { id: "c1", teacher_id: TEACHER.id, name: "Hafızlık", created_at: "2026-01-02" }
      ],
      class_students: [{ id: "m0", class_id: "cls-5a", student_id: "stu-ali" }, { id: "m1", class_id: "c1", student_id: "stu-ayse" }],
      teacher_class_access: [{ teacher_id: TEACHER.id, class_id: "cls-5a" }, { teacher_id: TEACHER.id, class_id: "c1" }]
    }) });
    await app.call("teacherTab", "raporlar");
    await app.flush();
    app.set("activeTeacherClassSelect", "c1");
    await app.flush();
    const weeks = accordions("#teacherClassWeeklyHistory");
    expect(weeks.map(w => w.dataset.week)).toEqual(["2026-11-23", "2026-11-16"]);
    await clickHeader(weeks[1]);
    expect(app.$$('#teacherClassWeeklyHistory [data-week="2026-11-16"] [data-sid]').map(n => n.dataset.sid)).toEqual(["stu-ayse"]);
  });

  it("shows a load error (with retry) instead of 'no records' when the query fails", async () => {
    await openReports();
    app.fake.failNext("daily_activity_logs", "permission denied", "select");
    await app.call("loadTeacherClassWeeklyHistory");
    await app.flush();
    const t = app.text("teacherClassWeeklyHistory");
    expect(t).toContain("Kayıtlar yüklenemedi");
    expect(t).toContain("permission denied");
    const retry = app.$$("#teacherClassWeeklyHistory button").find(b => b.textContent.includes("Tekrar Dene"));
    retry.click();
    await app.flush();
    expect(accordions("#teacherClassWeeklyHistory")).toHaveLength(3);
  });

  it("keeps working without the snapshot table (migration not run yet)", async () => {
    await openReports();
    app.fake.failNext("student_weekly_target_snapshots", 'relation "student_weekly_target_snapshots" does not exist', "select");
    await app.call("loadTeacherClassWeeklyHistory");
    await app.flush();
    const old = app.$('#teacherClassWeeklyHistory [data-week="2026-11-09"]');
    await clickHeader(old);
    const ali = old.querySelector('[data-sid="stu-ali"]');
    await clickHeader(ali);
    expect(bodyText(ali)).toContain("Hedef: 3/8 (%38)"); // falls back to the live target
  });
});

describe("Raporlar > Haftalık Çetele Geçmişi > Öğrenci Seç", () => {
  it("switches mode and lists the selected student's weeks, all closed", async () => {
    await openReports();
    await app.call("setWeeklyHistoryMode", "student");
    await app.flush();
    expect(app.visible("whStudentPane")).toBe(true);
    expect(app.visible("whClassPane")).toBe(false);
    expect(app.byId("whModeStudentBtn").getAttribute("aria-pressed")).toBe("true");

    app.set("archiveReportStudent", "stu-ali");
    await app.flush();
    const weeks = accordions("#teacherWeeklyArchiveResult");
    expect(weeks).toHaveLength(2);
    expect(weeks.every(w => !isOpen(w))).toBe(true);
    await clickHeader(weeks[1]);
    expect(bodyText(weeks[1])).toContain("Kur'an Okuma: 3 sayfa (6 puan) · Hedef: 3/3 (%100)");
  });

  it("refuses a student outside the teacher's scope", async () => {
    await openReports();
    const sel = app.byId("archiveReportStudent");
    const opt = app.document.createElement("option");
    opt.value = "stu-baska-sinif";
    opt.textContent = "Başka";
    sel.appendChild(opt);
    sel.value = "stu-baska-sinif";
    const before = app.fake.queries({ table: "daily_activity_logs", op: "select" }).length;
    await app.call("loadTeacherStudentWeeklyArchive");
    expect(app.text("teacherWeeklyArchiveResult")).toContain("yetkiniz yok");
    expect(app.fake.queries({ table: "daily_activity_logs", op: "select" }).length).toBe(before);
  });
});

describe("Öğrenciler > öğrenci kartı > Hedefler", () => {
  it("shows the same weekly history, every week closed", async () => {
    app = await teacherApp({ seed: seed() });
    await app.call("teacherTab", "ogrenciler");
    await app.flush();
    await app.call("openStudentActionCard", "stu-ali", "hedefler");
    await app.flush();
    const weeks = accordions("#cardWeeklyHistory_stu-ali");
    expect(weeks).toHaveLength(2);
    expect(weeks.every(w => !isOpen(w))).toBe(true);
    await clickHeader(weeks[0]);
    expect(isOpen(weeks[0])).toBe(true);
    expect(bodyText(weeks[0])).toContain("Toplam Puan: 18 (Çetele: 13, Ödev: +3, Not: +2)");
    await clickHeader(weeks[0]);
    expect(isOpen(weeks[0])).toBe(false);
  });
});

describe("student and teacher screens match", () => {
  it("every week's detail text is identical (apart from the student's edit button)", async () => {
    app = await studentApp({ seed: seed() });
    app.call("ogrenciTab", "gelisim");
    await app.flush();
    const studentWeeks = accordions("#studentWeeklyArchiveList").map(w => ({
      head: w.querySelector(".sub-accordion-btn").textContent.replace(/[▲▼]/g, "").trim(),
      body: bodyText(w).replace("✏️ Bu Haftanın Çetelesini Düzenle", "").trim()
    }));
    app.close();

    app = await teacherApp({ seed: seed() });
    await app.call("teacherTab", "ogrenciler");
    await app.flush();
    await app.call("openStudentActionCard", "stu-ali", "hedefler");
    await app.flush();
    const teacherWeeks = accordions("#cardWeeklyHistory_stu-ali").map(w => ({
      head: w.querySelector(".sub-accordion-btn").textContent.replace(/[▲▼]/g, "").trim(),
      body: bodyText(w)
    }));

    expect(studentWeeks.length).toBe(2);
    expect(teacherWeeks).toEqual(studentWeeks);
  });

  it("the student's own table still opens the current week and keeps the edit button", async () => {
    app = await studentApp({ seed: seed() });
    app.call("ogrenciTab", "gelisim");
    await app.flush();
    const [first, second] = accordions("#studentWeeklyArchiveList");
    expect(isOpen(first)).toBe(true);
    expect(isOpen(second)).toBe(false);
    expect(bodyText(first)).toContain("Bu Haftanın Çetelesini Düzenle");
  });
});

describe("weekly target snapshots", () => {
  const snaps = () => app.fake.rows("student_weekly_target_snapshots")
    .filter(r => r.student_id === "stu-ali")
    .map(r => [r.week_start, r.activity_key, Number(r.weekly_target)])
    .sort();

  it("changing a target stores it for the current week only; older weeks keep their snapshot", async () => {
    app = await teacherApp({ seed: seed() });
    const inp = app.document.createElement("input");
    inp.id = "tmpTargetInput";
    inp.value = "10";
    app.document.body.appendChild(inp);
    await app.call("updateRecurringTarget", "stu-ali", "kuran", "tmpTargetInput");
    await app.flush();
    expect(snaps()).toEqual([["2026-11-09", "kuran", 3], ["2026-11-23", "kuran", 10]]);
  });

  it("removing a target writes 0 so an older snapshot is not carried forward", async () => {
    app = await teacherApp({ seed: seed() });
    await app.call("deleteRecurringTarget", "stu-ali", "kuran");
    await app.flush();
    expect(snaps()).toEqual([["2026-11-09", "kuran", 3], ["2026-11-23", "kuran", 0]]);
    expect(app.fake.rows("daily_activity_logs")).toHaveLength(4); // no record deleted
  });

  it("saving the tracker snapshots this week once and never overwrites it", async () => {
    app = await teacherApp({ seed: seed() });
    await app.call("teacherTab", "ogrenciler");
    await app.flush();
    await app.call("openStudentActionCard", "stu-ali", "hedefler");
    await app.flush();
    await app.call("saveStudentCardTracker", "stu-ali");
    await app.flush();
    expect(snaps()).toEqual([["2026-11-09", "kuran", 3], ["2026-11-23", "kuran", 8]]);

    app.fake.rows("student_activity_targets").find(t => t.student_id === "stu-ali").weekly_target = 99;
    await app.call("saveStudentCardTracker", "stu-ali");
    await app.flush();
    expect(snaps()).toEqual([["2026-11-09", "kuran", 3], ["2026-11-23", "kuran", 8]]);
  });

  it("a failing snapshot write never blocks the tracker save", async () => {
    app = await studentApp({ seed: seed() });
    app.fake.failNext("student_weekly_target_snapshots", "relation does not exist", "select");
    await app.call("gunlukKaydet");
    await app.flush();
    expect(app.fake.queries({ table: "daily_activity_logs", op: "upsert" }).length).toBeGreaterThan(0);
  });
});

describe("review fixes", () => {
  const snapsOf = sid => app.fake.rows("student_weekly_target_snapshots")
    .filter(r => r.student_id === sid)
    .map(r => [r.week_start, r.activity_key, Number(r.weekly_target)])
    .sort();
  const noSnapSeed = () => seed({ student_weekly_target_snapshots: [] });

  it("first target change saves the old targets as last week's baseline, so past weeks keep them", async () => {
    app = await teacherApp({ seed: noSnapSeed() });
    const inp = app.document.createElement("input");
    inp.id = "tmpTargetInput";
    inp.value = "16";
    app.document.body.appendChild(inp);
    await app.call("updateRecurringTarget", "stu-ali", "kuran", "tmpTargetInput");
    await app.flush();
    expect(snapsOf("stu-ali")).toEqual([["2026-11-16", "kuran", 8], ["2026-11-23", "kuran", 16]]);

    await app.call("teacherTab", "raporlar");
    await app.flush();
    const old = app.$('#teacherClassWeeklyHistory [data-week="2026-11-09"]');
    await clickHeader(old);
    const ali = old.querySelector('[data-sid="stu-ali"]');
    await clickHeader(ali);
    expect(bodyText(ali)).toContain("Hedef: 3/8 (%38)"); // old target 8, not the new 16
  });

  it("a brand-new target is recorded as 0 in the baseline (it did not exist before)", async () => {
    app = await teacherApp({ seed: noSnapSeed() });
    const inp = app.document.createElement("input");
    inp.id = "tmpTargetInput";
    inp.value = "20";
    app.document.body.appendChild(inp);
    await app.call("updateRecurringTarget", "stu-ali", "namaz", "tmpTargetInput");
    await app.flush();
    expect(snapsOf("stu-ali")).toEqual([
      ["2026-11-16", "kuran", 8], ["2026-11-16", "namaz", 0],
      ["2026-11-23", "kuran", 8], ["2026-11-23", "namaz", 20]
    ]);
  });

  it("tracker-save snapshots are insert-only (ignoreDuplicates), so a restricted student policy suffices", async () => {
    app = await studentApp({ seed: noSnapSeed() });
    await app.call("gunlukKaydet");
    await app.flush();
    const up = app.fake.queries({ table: "student_weekly_target_snapshots", op: "upsert" });
    expect(up.length).toBe(1);
    expect(up[0].options.ignoreDuplicates).toBe(true);
    expect(snapsOf("stu-ali")).toEqual([["2026-11-23", "kuran", 8]]);
  });

  it("resetting all targets writes 0 for this week, so old targets are not carried forward", async () => {
    app = await teacherApp({ seed: seed() });
    await app.call("resetTracking", "targets");
    await app.flush();
    expect(snapsOf("stu-ali")).toEqual([["2026-11-09", "kuran", 3], ["2026-11-23", "kuran", 0]]);
    expect(snapsOf("stu-ayse")).toEqual([["2026-11-16", "kuran", 6], ["2026-11-23", "kuran", 0]]);
  });

  it("class average counts only students with targets; others show 'Hedef yok'", async () => {
    app = await teacherApp({ seed: seed({ student_activity_targets: [{ id: "t1", student_id: "stu-ali", activity_key: "kuran", weekly_target: 8 }] }) });
    await app.call("teacherTab", "raporlar");
    await app.flush();
    const thisWeek = app.$('#teacherClassWeeklyHistory [data-week="2026-11-23"]');
    expect(thisWeek.querySelector(".sub-accordion-btn").textContent).toContain("Ort. %50");
    await clickHeader(thisWeek);
    expect(thisWeek.querySelector('[data-sid="stu-ayse"] .sub-accordion-btn').textContent).toContain("Hedef yok");
  });

  it("reads past the 1000-row page limit", async () => {
    const many = Array.from({ length: 1005 }, (_, i) => ({ id: "m" + String(i).padStart(4, "0"), student_id: "stu-ali", activity_key: "kuran", amount: 1, activity_date: "2026-11-02" }));
    app = await teacherApp({ seed: seed({ daily_activity_logs: many }) });
    await app.call("teacherTab", "raporlar");
    await app.flush();
    await app.call("setWeeklyHistoryMode", "student");
    app.set("archiveReportStudent", "stu-ali");
    await app.flush();
    expect(app.text("teacherWeeklyArchiveResult")).toContain("Kur'an Okuma: 1005 sayfa");
  });

  it("splits large student lists into batches of 100", async () => {
    app = await teacherApp({ seed: seed() });
    const ids = Array.from({ length: 150 }, (_, i) => "x" + i);
    const before = app.fake.queries({ table: "daily_activity_logs", op: "select" }).length;
    await app.call("fetchWeeklyHistoryData", ids);
    expect(app.fake.queries({ table: "daily_activity_logs", op: "select" }).length - before).toBe(2);
  });
});

describe("stale responses", () => {
  it("a slower, older class request does not overwrite the newer one", async () => {
    app = await teacherApp({ seed: seed() });
    await app.call("teacherTab", "raporlar");
    await app.flush();
    const win = app.window;
    const real = win.fetchWeeklyHistoryData;
    let releaseFirst;
    const gate = new Promise(r => { releaseFirst = r; });
    let calls = 0;
    win.fetchWeeklyHistoryData = async ids => {
      calls++;
      if (calls === 1) await gate; // the first (older) request answers last
      return real(ids);
    };
    const students = app.g("tumOgrenciListesi");
    const older = app.call("loadTeacherClassWeeklyHistory", students);                          // both students
    const newer = app.call("loadTeacherClassWeeklyHistory", students.filter(s => s.id === "stu-ayse")); // Ayşe only
    await newer;
    releaseFirst();
    await older;
    await app.flush();
    win.fetchWeeklyHistoryData = real;
    const weeks = accordions("#teacherClassWeeklyHistory").map(w => w.dataset.week);
    expect(weeks).toEqual(["2026-11-23", "2026-11-16"]); // Ayşe's weeks only, not Ali's 09.11
  });
});
