import { describe, it, expect, afterEach } from "vitest";
import { teacherApp, studentApp, appErrors, baseSeed } from "../helpers/fixtures.js";

// Fixed now: Wed 2026-11-25 → week 2026-11-23..29, month 2026-11-01..30
let app;
afterEach(() => {
  if (app) expect(appErrors(app)).toEqual([]);
  app?.close();
  app = null;
});

const reportSeed = () => baseSeed({ tables: {
  daily_activity_logs: [
    { student_id: "stu-ali", activity_key: "kuran", amount: 10, activity_date: "2026-11-23" },   // this week: 20p
    { student_id: "stu-ali", activity_key: "kuran", amount: 5, activity_date: "2026-11-09" },    // earlier in month: 10p
    { student_id: "stu-ayse", activity_key: "namaz", amount: 35, activity_date: "2026-11-23" }   // this week: 35p
  ],
  student_activity_targets: [
    { id: "t1", student_id: "stu-ali", activity_key: "kuran", weekly_target: 10 },
    { id: "t2", student_id: "stu-ayse", activity_key: "namaz", weekly_target: 70 }
  ],
  homeworks: [{ id: "h1", student_id: "stu-ali", title: "Fatiha" }],
  homework_submissions: [
    { id: "s1", homework_id: "h1", student_id: "stu-ali", status: "submitted", teacher_points: null, submitted_at: "2026-11-24T10:00:00Z" }
  ]
} });

async function openReports(opts = {}) {
  app = await teacherApp({ seed: reportSeed(), ...opts });
  await app.call("teacherTab", "raporlar");
  await app.flush();
}

describe("teacher reports", () => {
  it("class overview shows weekly points and goal success per student", async () => {
    await openReports();
    const t = app.text("classOverview");
    expect(t).toContain("Genel Sınıf Durumu (2026-11-23 – 2026-11-29)");
    expect(t).toMatch(/Ali Yılmaz.*Puan: 20 .*Hedef Başarısı: %100/s);
    expect(t).toMatch(/Ayşe Kaya.*Puan: 35 .*Hedef Başarısı: %50/s);
  });

  it("weekly report lists goal details", async () => {
    await openReports();
    const t = app.text("teacherWeeklyReport");
    expect(t).toContain("• Kur'an Okuma: 10 / 10 sayfa (%100)");
    expect(t).toContain("• Namaz: 35 / 70 vakit (%50)");
  });

  it("monthly report uses the whole month and 4× targets", async () => {
    await openReports();
    const t = app.text("teacherMonthlyReport");
    expect(t).toContain("Aylık Rapor (2026-11-01 – 2026-11-30)");
    // Ali: 15 pages → 30p, target 40 → 38%
    expect(t).toMatch(/Ali Yılmaz — Aylık Puan: 30 · Aylık Hedef Başarısı: %38/);
    expect(t).toContain("Henüz aylık dönem arşivi alınmadı.");
  });

  it("daily report shows a day's amounts and points", async () => {
    await openReports();
    app.set("dailyReportStudent", "stu-ali");
    app.set("dailyReportDate", "2026-11-23");
    await app.call("loadTeacherDailyReport");
    const t = app.text("dailyReportResult");
    expect(t).toContain("2026-11-23 Tarihli Kayıt");
    expect(t).toContain("Kur'an Okuma: 10 sayfa (20 puan)");
    expect(t).toContain("Namaz: 0 vakit (0 puan)");
    expect(t).toContain("Günlük Toplam Puan: 20");
  });

  it("daily report asks for a date", async () => {
    await openReports();
    app.set("dailyReportDate", "");
    await app.call("loadTeacherDailyReport");
    expect(app.text("dailyReportResult")).toBe("Lütfen öğrenci ve tarih seçin.");
  });

  it("exports the weekly report as a semicolon CSV with BOM", async () => {
    await openReports();
    let clicked = null;
    app.window.HTMLAnchorElement.prototype.click = function () { clicked = { href: this.href, download: this.download }; };
    app.call("exportReportsCSV");
    expect(clicked.download).toBe("gelisim-raporu-2026-11-25.csv");
    const blob = app.log.blobs.find(b => b.url === clicked.href).blob;
    expect(blob.type).toBe("text/csv;charset=utf-8;");
    const text = await blob.text();
    // Blob.text() decodes UTF-8 and strips the BOM, so check the raw bytes for it
    const bytes = new Uint8Array(await blob.arrayBuffer());
    expect(Array.from(bytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    const lines = text.split("\n");
    expect(lines[0]).toBe('"Dönem";"Öğrenci";"Sınıflar";"Seviye";"Toplam Puan";"Çetele Puanı";"Ödev Puanı";"Not Puanı";"Hedef Başarı %"');
    expect(lines[1]).toBe('"2026-11-23..2026-11-29";"Ali Yılmaz";"3. sınıf";"Elif Ba";"20";"20";"0";"0";"100"');
    expect(lines.length).toBe(3);
  });

  it("export without report data alerts", async () => {
    app = await teacherApp({ seed: baseSeed({ tables: { students: [] } }) });
    app.call("exportReportsCSV");
    expect(app.log.alerts).toEqual(["Önce rapor verisi oluşturun."]);
  });

  it("archiveCurrentMonthSnapshot stores the month in localStorage and lists it", async () => {
    await openReports();
    await app.call("archiveCurrentMonthSnapshot");
    await app.flush();
    const archive = JSON.parse(app.window.localStorage.getItem("gelisim_takip_aylik_arsiv_v1"));
    expect(Object.keys(archive)).toEqual(["2026-11"]);
    expect(archive["2026-11"].classFilter).toBe("ALL");
    expect(archive["2026-11"].rows.map(r => [r.full_name, r.puan])).toEqual([["Ali Yılmaz", 30], ["Ayşe Kaya", 35]]);
    expect(app.text("toastBanner")).toBe("🗄️ 2026-11 aylık dönem raporu arşive kaydedildi!");
    expect(app.text("teacherMonthlyReport")).toContain("2026-11 · Arşivlenme:");
  });
});

describe("teacher dashboard summary", () => {
  it("shows totals, averages, goals met and notifications", async () => {
    app = await teacherApp({ seed: reportSeed() });
    await app.call("loadTeacherDashboardSummary", true);
    expect(app.text("sumStudents")).toBe("2");
    expect(app.text("sumActive")).toBe("2 / 2");
    expect(app.text("sumAvgPoints")).toBe("27.5");
    expect(app.text("sumAvgRate")).toBe("%75");
    expect(app.text("sumGoalsMet")).toBe("1 / 2");
    const n = app.text("teacherNotificationsPanel");
    expect(n).toContain("1 onay bekleyen ödev gönderimi");
    expect(n).toContain("Ali Yılmaz (Fatiha)");
    expect(n).toContain("Bu hafta 2 çetele değişikliği yapıldı.");
    // 1 pending submission + 2 tracker changes
    expect(app.text("headerNotifCount")).toBe("3");
  });

  it("lists students without tracker entries this week", async () => {
    app = await teacherApp();
    await app.call("loadTeacherDashboardSummary", true);
    expect(app.text("teacherNotificationsPanel")).toContain("henüz çetele girmeyen 2 öğrenci: Ali Yılmaz, Ayşe Kaya");
    expect(app.text("sumActive")).toBe("0 / 2");
  });

  it("clicking the pending notification opens the homework page", async () => {
    app = await teacherApp({ seed: reportSeed() });
    await app.call("loadTeacherDashboardSummary", true);
    app.$$("#teacherNotificationsPanel .notif-item").find(n => n.textContent.includes("onay bekleyen")).click();
    await app.flush();
    expect(app.visible("odevlerBolumu")).toBe(true);
  });
});

describe("student notifications", () => {
  it("counts homework buckets, notes and tracker changes", async () => {
    app = await studentApp({ seed: baseSeed({ tables: {
      homeworks: [
        { id: "h1", student_id: "stu-ali", title: "A" },
        { id: "h2", student_id: "stu-ali", title: "B" },
        { id: "h3", student_id: "stu-ali", title: "C" }
      ],
      homework_submissions: [
        { id: "s2", homework_id: "h2", student_id: "stu-ali", status: "revision_requested", submitted_at: "2026-11-24T10:00:00Z" },
        { id: "s3", homework_id: "h3", student_id: "stu-ali", status: "reviewed", submitted_at: "2026-11-24T10:00:00Z" }
      ],
      memory_records: [{ id: "n1", student_id: "stu-ali", title: "Aferin", content: "Güzel", points: 2, created_at: "2026-11-24T10:00:00Z" }],
      daily_activity_logs: [{ student_id: "stu-ali", activity_key: "kuran", amount: 3, activity_date: "2026-11-23" }]
    } }) });
    const t = app.text("ogrenciBildirimKutusu");
    expect(t).toContain("🟠 Yapılacaklar: 1");
    expect(t).toContain("↩️ Düzeltilecekler: 1");
    expect(t).toContain("🔵 Onay Bekleyen: 0");
    expect(t).toContain("✅ Tamamlanan: 1");
    expect(t).toContain("1 ödevin düzeltme için geri gönderildi!");
    expect(t).toContain("Yeni Gelişim Notu: Aferin (+2 puan) — Güzel");
    expect(t).toContain("1 çetele değişikliği");
    // only actionable items count: 1 todo + 1 revise + 1 note (done homework / tracker logs are informational)
    expect(app.text("headerNotifCount")).toBe("3");
    const badge = app.$("#studentNavGroups .nav-badge[data-badge-for='odev']");
    expect(badge.hidden).toBe(false);
    expect(badge.textContent).toBe("2"); // todo + revise
  });

  it("summary pills open the matching homework bucket", async () => {
    app = await studentApp({ seed: baseSeed({ tables: {
      homeworks: [{ id: "h1", student_id: "stu-ali", title: "A" }, { id: "h3", student_id: "stu-ali", title: "C" }],
      homework_submissions: [{ id: "s3", homework_id: "h3", student_id: "stu-ali", status: "reviewed", submitted_at: "2026-11-24T10:00:00Z" }]
    } }) });
    app.$$("#ogrenciBildirimKutusu button.summary-pill").find(b => b.textContent.includes("Tamamlanan")).click();
    await app.flush();
    expect(app.visible("ogrOdevlerKart")).toBe(true);
    const doneBtn = app.$("#ogrenciOdevler .hw-bucket-header-btn[data-bucket='done']");
    expect(doneBtn.getAttribute("aria-expanded")).toBe("true");
  });

  it("shows an empty-state message", async () => {
    app = await studentApp();
    expect(app.text("ogrenciBildirimKutusu")).toContain("Şu an yeni bildirimin yok.");
    expect(app.text("headerNotifCount")).toBe("0");
  });
});
