// Teacher → Öğrenciler → student card: the detail panel and its sub-sections
// (homeworks, targets & tracker, development file), plus the weekly archives.
import { describe, it, expect, afterEach } from "vitest";
import { teacherApp, studentApp, appErrors, baseSeed } from "../helpers/fixtures.js";

// Fixed now: Wed 2026-11-25 → week 2026-11-23..29
let app;
afterEach(() => {
  if (app) expect(appErrors(app)).toEqual([]);
  app?.close();
  app = null;
});

const cardSeed = () => baseSeed({ tables: {
  daily_activity_logs: [
    { id: "l1", student_id: "stu-ali", activity_key: "kuran", amount: 4, activity_date: "2026-11-24" }, // 8p this week
    { id: "l2", student_id: "stu-ali", activity_key: "namaz", amount: 5, activity_date: "2026-11-25" }, // 5p this week
    { id: "l3", student_id: "stu-ali", activity_key: "kuran", amount: 3, activity_date: "2026-11-10" }  // older week
  ],
  student_activity_targets: [
    { id: "t1", student_id: "stu-ali", activity_key: "kuran", weekly_target: 8 }
  ],
  homeworks: [
    { id: "h1", student_id: "stu-ali", title: "Fatiha ezberi", description: "Oku", assigned_at: "2026-11-20T08:00:00Z" },
    { id: "h2", student_id: "stu-ali", title: "İhlas ezberi", description: "Oku", assigned_at: "2026-11-21T08:00:00Z" }
  ],
  homework_submissions: [
    { id: "s1", homework_id: "h1", student_id: "stu-ali", answer_text: "Ezberledim", status: "reviewed", teacher_points: 3, submitted_at: "2026-11-24T09:00:00Z" }
  ],
  memory_records: [
    { id: "n1", student_id: "stu-ali", title: "Güzel okuma", content: "Tecvide dikkat etti", points: 2, created_at: "2026-11-24T10:00:00Z" }
  ],
  memorization_items: [
    { id: "stu-ali__fil", student_id: "stu-ali", category: "Namaz Sure/Dua", title: "Fil Suresi", arabic_level: 3, turkish_level: 0 }
  ]
} });

async function openCard(sid = "stu-ali", section = null) {
  app = await teacherApp({ seed: cardSeed() });
  await app.call("teacherTab", "ogrenciler");
  await app.flush();
  await app.call("openStudentActionCard", sid, section);
  await app.flush();
}

const panelText = () => app.text("studentMiniDetailPanel");
const sectionText = () => app.text("studentCardDynamicSection");
const clickPanelButton = async label => {
  const btn = app.$$("#studentMiniDetailPanel button").find(b => b.textContent.includes(label));
  if (!btn) throw new Error("No button: " + label);
  btn.click();
  await app.flush();
};

describe("student card list", () => {
  it("shows the number of updates per student on the mini cards", async () => {
    app = await teacherApp({ seed: cardSeed() });
    await app.call("teacherTab", "ogrenciler");
    await app.flush();
    const card = sid => app.$(`.student-mini-card[data-sid="${sid}"]`);
    expect(card("stu-ali").textContent).toMatch(/\d+ güncelleme/);
    expect(card("stu-ayse").textContent).toContain("0 güncelleme");
    expect(Number(card("stu-ali").textContent.match(/(\d+) güncelleme/)[1])).toBeGreaterThan(0);
  });
});

describe("student detail panel", () => {
  it("shows weekly points, goal success, streak and the action buttons", async () => {
    await openCard();
    const t = panelText();
    expect(t).toContain("Ali Yılmaz");
    expect(t).toContain("Kur'an Seviyesi: Elif Ba");
    // tracker 8 + 5 = 13 points, homework +3 (approved this week), note +2 → 18
    expect(t).toMatch(/Haftalık Puan\s*18/);
    expect(t).toMatch(/Hedef Başarısı\s*%50/); // 4 of 8 pages
    expect(t).toMatch(/🔥 \d+ gün/);
    for (const label of ["Öğrencinin Ödevleri", "Hedefleri & Çetelesi", "Gelişim Dosyası", "Şifre Yenile", "Kapat"]) {
      expect(t).toContain(label);
    }
    expect(t).not.toContain("Öğrenciyi Sil"); // öğrenci silme yalnızca yönetici
    expect(app.$('.student-mini-card[data-sid="stu-ali"]').classList.contains("selected")).toBe(true);
  });

  it("'Kapat' closes the panel and clears the selection", async () => {
    await openCard();
    await clickPanelButton("Kapat");
    expect(app.byId("studentMiniDetailPanel").style.display).toBe("none");
    expect(app.g("seciliOgrenciKartId")).toBeNull();
    expect(app.$$(".student-mini-card.selected")).toEqual([]);
  });

  it("reports an unknown student instead of crashing", async () => {
    await openCard("does-not-exist");
    expect(panelText()).toBe("Öğrenci kaydı bulunamadı.");
  });

  it("'Öğrencinin Ödevleri' lists every homework with its status", async () => {
    await openCard();
    await clickPanelButton("Öğrencinin Ödevleri");
    const t = sectionText();
    expect(t).toContain("Ali Yılmaz — Ödevleri (2)");
    expect(t).toContain("Fatiha ezberi");
    expect(t).toContain("İhlas ezberi");
    expect(t).toContain("Henüz teslim edilmedi"); // h2
    expect(t).toContain("Ezberledim");            // h1 answer
  });

  it("a student without homework gets a placeholder", async () => {
    await openCard("stu-ayse", "odevler");
    expect(sectionText()).toContain("Bu öğrenciye henüz ödev atanmamış.");
  });

  it("'Hedefleri & Çetelesi' shows goals and today's tracker inputs", async () => {
    await openCard(undefined, "hedefler");
    const t = sectionText();
    expect(t).toContain("Kur'an Okuma");
    expect(t).toMatch(/Haftalık: 4 \/ 8 sayfa/);
    expect(app.byId("card_trk_stu-ali_kuran").value).toBe("0");  // nothing on 2026-11-25 for kuran
    expect(app.byId("card_trk_stu-ali_namaz").value).toBe("5");
  });

  it("the teacher can correct a student's tracker from the card", async () => {
    await openCard(undefined, "hedefler");
    app.byId("card_trk_stu-ali_kuran").value = "6";
    app.byId("card_trk_stu-ali_namaz").value = "-3"; // negative → 0
    await app.call("saveStudentCardTracker", "stu-ali");
    await app.flush();
    const rows = app.fake.rows("daily_activity_logs").filter(r => r.student_id === "stu-ali" && r.activity_date === "2026-11-25");
    expect(rows.find(r => r.activity_key === "kuran").amount).toBe(6);
    expect(rows.find(r => r.activity_key === "namaz").amount).toBe(0);
    expect(app.text("toastBanner")).toBe("✅ Öğrenci çetelesi güncellendi.");
    // section is re-opened with the new values
    expect(app.byId("card_trk_stu-ali_kuran").value).toBe("6");
  });

  it("shows the DB error when the card tracker cannot be saved", async () => {
    await openCard(undefined, "hedefler");
    app.fake.failNext("daily_activity_logs", "permission denied", "upsert");
    await app.call("saveStudentCardTracker", "stu-ali");
    await app.flush();
    expect(app.text("cardTrackerMsg_stu-ali")).toBe("⚠️ Kaydedilemedi: permission denied");
  });

  it("'Gelişim Dosyası' summarises homeworks, notes and memorization", async () => {
    await openCard();
    await clickPanelButton("Gelişim Dosyası");
    const t = sectionText();
    expect(t).toContain("Ali Yılmaz — Gelişim Dosyası");
    expect(t).toMatch(/Ödev \/ Gönderi\s*2 \/ 1/);
    expect(t).toMatch(/Çalışılan Ezber\s*1/);
    expect(t).toContain("Fatiha ezberi");
    expect(t).toContain("Tamamlanan");
    expect(t).toContain("Yapılacak");
    expect(t).toContain("Gelişim Notları (1)");
    expect(t).toContain("Güzel okuma");
  });

  it("the open card survives a list re-render (e.g. after filtering)", async () => {
    await openCard();
    await app.call("renderStudentListCards", app.g("gorunenOgrenciListesi"));
    await app.flush();
    expect(app.g("seciliOgrenciKartId")).toBe("stu-ali");
    expect(panelText()).toContain("Ali Yılmaz");
  });
});

describe("weekly archives", () => {
  it("teacher archive groups a student's tracker by week, newest first", async () => {
    app = await teacherApp({ seed: cardSeed() });
    await app.call("teacherTab", "raporlar");
    await app.flush();
    app.set("archiveReportStudent", "stu-ali");
    await app.flush();
    const headers = app.$$("#teacherWeeklyArchiveResult .accordion-head, #teacherWeeklyArchiveResult summary, #teacherWeeklyArchiveResult button")
      .map(h => h.textContent);
    const t = app.text("teacherWeeklyArchiveResult");
    // Same calculation as the student page: tracker 13 + homework 3 + note 2
    expect(t).toContain("Toplam Puan: 18 (Çetele: 13, Ödev: +3, Not: +2)");
    expect(t).toContain("Hedef: 4/8 (%50)");
    expect(t).toContain("Toplam Puan: 6 (Çetele: 6, Ödev: +0, Not: +0)"); // week of 2026-11-10: 3 pages × 2
    expect(t.indexOf("23.11.2026")).toBeLessThan(t.indexOf("09.11.2026"));
    expect(headers.length).toBeGreaterThan(0);
  });

  it("teacher archive: empty student and no selection", async () => {
    app = await teacherApp({ seed: cardSeed() });
    await app.call("teacherTab", "raporlar");
    app.set("archiveReportStudent", "stu-ayse");
    await app.flush();
    // Like the student page, the current week is always listed (with zero values)
    expect(app.text("teacherWeeklyArchiveResult")).toContain("Bu haftada çetele girişi bulunmuyor.");
    app.byId("archiveReportStudent").value = "";
    await app.call("loadTeacherStudentWeeklyArchive");
    expect(app.text("teacherWeeklyArchiveResult")).toBe("Lütfen öğrenci seçin.");
  });

  it("student archive shows this week first with goal % and point breakdown", async () => {
    app = await studentApp({ seed: cardSeed() });
    app.call("ogrenciTab", "gelisim");
    await app.flush();
    const t = app.text("studentWeeklyArchiveList");
    expect(t).toContain("Bu Hafta");
    // this week: tracker 13 + homework 3 + note 2
    expect(t).toContain("Toplam Puan: 18 (Çetele: 13, Ödev: +3, Not: +2)");
    expect(t).toContain("Hedef: 4/8 (%50)");
    expect(t.indexOf("Bu Hafta")).toBeLessThan(t.indexOf("6 puan"));
  });

  it("student archive always lists the current week, even without entries", async () => {
    app = await studentApp({ user: undefined, seed: baseSeed() });
    app.call("ogrenciTab", "gelisim");
    await app.flush();
    const t = app.text("studentWeeklyArchiveList");
    expect(t).toContain("Bu Hafta");
    expect(t).toContain("Bu haftada çetele girişi bulunmuyor.");
  });
});

describe("teacher notes list (Gelişim Notları)", () => {
  const notesSeed = () => baseSeed({ tables: {
    memory_records: [
      { id: "n1", student_id: "stu-ali", title: "Ali notu", content: "a", points: 1, created_at: "2026-11-20T08:00:00Z" },
      { id: "n2", student_id: "stu-ayse", title: "Ayşe notu", content: "b", points: 4, created_at: "2026-11-22T08:00:00Z" }
    ],
    teacher_classes: [{ id: "c1", teacher_id: "teacher-1", name: "3A" }, { id: "c2", teacher_id: "teacher-1", name: "4A" }],
    class_students: [{ class_id: "c1", student_id: "stu-ali" }, { class_id: "c2", student_id: "stu-ayse" }],
    teacher_class_access: [{ teacher_id: "teacher-1", class_id: "c1" }, { teacher_id: "teacher-1", class_id: "c2" }]
  } });

  it("lists all notes newest first with the student name", async () => {
    app = await teacherApp({ seed: notesSeed() });
    await app.call("teacherTab", "notlar");
    await app.flush();
    const cards = app.$$("#teacherNotesList .activity-item-card").map(c => c.textContent);
    expect(cards[0]).toContain("Ayşe Kaya");
    expect(cards[0]).toContain("(+4 puan)");
    expect(cards[1]).toContain("Ali Yılmaz");
  });

  it("only shows notes of the active class", async () => {
    app = await teacherApp({ seed: notesSeed() });
    await app.call("selectClassFromManager", "c1");
    await app.call("teacherTab", "notlar");
    await app.flush();
    expect(app.text("classManageMsg")).toBe("✅ Seçili sınıfa geçildi.");
    const t = app.text("teacherNotesList");
    expect(t).toContain("Ali notu");
    expect(t).not.toContain("Ayşe notu");
  });

  it("keeps the note when the delete is cancelled and alerts on errors", async () => {
    app = await teacherApp({ seed: notesSeed(), confirm: false });
    await app.call("teacherTab", "notlar");
    await app.call("deleteTeacherNote", "n1");
    expect(app.fake.rows("memory_records").length).toBe(2);
    app.close();

    app = await teacherApp({ seed: notesSeed() });
    await app.call("teacherTab", "notlar");
    app.fake.failNext("memory_records", "denied", "delete");
    await app.call("deleteTeacherNote", "n1");
    expect(app.log.alerts).toContain("Not silinemedi: denied");
    expect(app.fake.rows("memory_records").length).toBe(2);
  });

  it("shows a message when the notes cannot be loaded", async () => {
    app = await teacherApp({ seed: notesSeed() });
    app.fake.failNext("memory_records", "boom", "select");
    await app.call("loadTeacherNotesList");
    expect(app.text("teacherNotesList")).toBe("Notlar yüklenemedi.");
  });
});

describe("device notifications (Simge & Bildirim)", () => {
  it("granting permission shows a confirmation and sends a welcome notification", async () => {
    app = await teacherApp({ notificationPermission: "granted" });
    await app.call("teacherTab", "simge");
    await app.call("requestDeviceNotificationPermission");
    await app.flush();
    expect(app.text("pushPermissionStatus")).toContain("bildirim izni AÇIK");
    expect(app.log.notifications.map(n => n.title)).toContain("Gelişim Takip Bildirimleri Aktif");
  });

  it("a denied permission is reported and nothing is sent", async () => {
    app = await teacherApp({ notificationPermission: "denied" });
    await app.call("requestDeviceNotificationPermission");
    await app.flush();
    expect(app.text("toastBanner")).toBe("⚠️ Bildirim izni verilmedi.");
    expect(app.text("pushPermissionStatus")).toContain("engellenmiş");
    expect(app.log.notifications).toEqual([]);
  });

  it("the test notification always shows a toast and only notifies with permission", async () => {
    app = await teacherApp({ notificationPermission: "default" });
    app.call("sendTestDeviceNotification");
    expect(app.text("toastBanner")).toContain("Gelişim Takip Test Bildirimi");
    expect(app.log.notifications).toEqual([]);
    app.close();

    app = await teacherApp({ notificationPermission: "granted" });
    app.call("sendTestDeviceNotification");
    await app.flush();
    expect(app.log.notifications.map(n => n.title)).toEqual(["Gelişim Takip Test Bildirimi"]);
  });
});
