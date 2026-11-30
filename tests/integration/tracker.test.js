import { describe, it, expect, afterEach } from "vitest";
import { studentApp, teacherApp, appErrors, baseSeed } from "../helpers/fixtures.js";

// Fixed now: Wed 2026-11-25 → week 2026-11-23 .. 2026-11-29
let app;
afterEach(() => {
  if (app) expect(appErrors(app)).toEqual([]);
  app?.close();
  app = null;
});

const seedWith = tables => baseSeed({ tables });

describe("fetchActiveActivities", () => {
  it("loads only active activities, sorted by name, with effective weekly cap", async () => {
    app = await studentApp();
    const acts = await app.call("fetchActiveActivities");
    expect(acts.map(a => a.activity_key)).toEqual(["kuran", "namaz"]); // "Kur'an Okuma" < "Namaz"
    expect(acts.find(a => a.activity_key === "namaz")).toMatchObject({ max_amount: 35, max_weekly_amount: 35 });
    expect(acts.find(a => a.activity_key === "kuran")).toMatchObject({ max_amount: 0, max_weekly_amount: 0 });
  });

  it("falls back to max_amount when max_weekly_amount is 0", async () => {
    const seed = baseSeed();
    seed.tables.activity_settings[0].max_amount = 20;
    app = await studentApp({ seed });
    const acts = await app.call("fetchActiveActivities");
    expect(acts.find(a => a.activity_key === "kuran").max_weekly_amount).toBe(20);
  });

  it("retries without max_weekly_amount when the column is missing (old DB)", async () => {
    app = await studentApp();
    app.fake.failNext("activity_settings", 'column "max_weekly_amount" does not exist', "select");
    const acts = await app.call("fetchActiveActivities");
    expect(acts.map(a => a.activity_key)).toEqual(["kuran", "namaz"]);
    const selects = app.fake.queries({ table: "activity_settings", op: "select" }).slice(-2);
    expect(selects.length).toBe(2);
  });

  it("keeps the previous list when the query fails", async () => {
    app = await studentApp();
    app.fake.failNext("activity_settings", "network down", "select");
    const acts = await app.call("fetchActiveActivities");
    expect(acts.map(a => a.activity_key)).toEqual(["kuran", "namaz"]);
  });
});

describe("loadDailyTracker (student çetele form)", () => {
  it("renders an input per active activity, pre-filled with this week's totals", async () => {
    app = await studentApp({ seed: seedWith({ daily_activity_logs: [
      { student_id: "stu-ali", activity_key: "kuran", amount: 4, activity_date: "2026-11-23" },
      { student_id: "stu-ali", activity_key: "kuran", amount: 3, activity_date: "2026-11-24" },
      { student_id: "stu-ali", activity_key: "kuran", amount: 50, activity_date: "2026-11-16" }, // previous week
      { student_id: "stu-ayse", activity_key: "kuran", amount: 9, activity_date: "2026-11-23" } // other student
    ] }) });
    expect(app.byId("act_kuran").value).toBe("7");
    expect(app.byId("act_namaz").value).toBe("0");
    expect(app.byId("act_eski")).toBe(null);
    expect(app.byId("act_namaz").getAttribute("max")).toBe("35");
    expect(app.byId("act_kuran").hasAttribute("max")).toBe(false);
    expect(app.text("gunlukAktiviteler")).toContain("Haftalık en fazla 35 vakit");
  });

  it("clamps the displayed total to the weekly cap and shows the weekly target", async () => {
    app = await studentApp({ seed: seedWith({
      daily_activity_logs: [{ student_id: "stu-ali", activity_key: "namaz", amount: 50, activity_date: "2026-11-23" }],
      student_activity_targets: [{ id: "t1", student_id: "stu-ali", activity_key: "namaz", weekly_target: 30 }]
    }) });
    expect(app.byId("act_namaz").value).toBe("35");
    expect(app.text("gunlukAktiviteler")).toContain("Haftalık Hedef: 35/30");
  });

  it("shows a message when there are no active activities", async () => {
    app = await studentApp({ seed: seedWith({ activity_settings: [] }) });
    expect(app.text("gunlukAktiviteler")).toBe("Şu an aktif etkinlik bulunmuyor.");
  });

  it("quick-add buttons and the cap work through the rendered DOM", async () => {
    app = await studentApp();
    const buttons = app.byId("act_namaz").closest(".tracker-card").querySelectorAll(".quick-add-row button");
    buttons[2].click(); // +5  (order: −1, +1, +5, Sıfırla)
    buttons[2].click();
    expect(app.byId("act_namaz").value).toBe("10");
    app.byId("act_namaz").value = "99";
    app.byId("act_namaz").dispatchEvent(new app.window.Event("input"));
    expect(app.byId("act_namaz").value).toBe("35");
    buttons[0].click(); // −1
    expect(app.byId("act_namaz").value).toBe("34");
    buttons[3].click(); // Sıfırla
    expect(app.byId("act_namaz").value).toBe("0");
  });

  it("shows live goal progress and an unsaved-changes indicator", async () => {
    app = await studentApp({ seed: seedWith({ student_activity_targets: [{ student_id: "stu-ali", activity_key: "namaz", weekly_target: 10 }] }) });
    const card = app.byId("act_namaz").closest(".tracker-card");
    expect(app.text("trackerDirtyIndicator")).toBe("Tüm değişiklikler kayıtlı");
    card.querySelector("button[data-quick='5']").click();
    expect(card.querySelector(".tracker-progress-fill").style.width).toBe("50%");
    expect(card.querySelector(".tracker-progress-label").textContent).toContain("5 kaldı");
    expect(app.text("trackerDirtyIndicator")).toBe("● Kaydedilmemiş değişiklik var");
    card.querySelector("button[data-quick='5']").click();
    expect(card.classList.contains("goal-met")).toBe(true);
    expect(card.querySelector(".tracker-target-text").textContent).toBe("10/10");
  });

  it("asks before leaving the tracker with unsaved changes", async () => {
    app = await studentApp({ confirm: false });
    app.byId("act_namaz").closest(".tracker-card").querySelector("button[data-quick='1']").click();
    app.call("ogrenciTab", "odev");
    expect(app.log.confirms.at(-1)).toContain("kaydedilmemiş");
    expect(app.visible("ogrCeteleKart")).toBe(true);
    expect(app.visible("ogrOdevlerKart")).toBe(false);
  });
});

describe("gunlukKaydet (save weekly tracker)", () => {
  it("upserts one row per activity on the week's Monday and shows progress", async () => {
    app = await studentApp();
    app.byId("act_kuran").value = "10";
    app.byId("act_namaz").value = "20";
    await app.call("gunlukKaydet");
    await app.flush();

    const up = app.fake.queries({ table: "daily_activity_logs", op: "upsert" }).at(-1);
    expect(up.options).toEqual({ onConflict: "student_id,activity_key,activity_date" });
    expect(up.payload).toEqual([
      { student_id: "stu-ali", activity_key: "kuran", amount: 10, activity_date: "2026-11-23" },
      { student_id: "stu-ali", activity_key: "namaz", amount: 20, activity_date: "2026-11-23" }
    ]);
    // stale rows of the same week (other days) are deleted first
    const del = app.fake.queries({ table: "daily_activity_logs", op: "delete" }).at(-1);
    expect(del.filters).toEqual([
      ["eq", "student_id", "stu-ali"], ["gte", "activity_date", "2026-11-23"],
      ["lte", "activity_date", "2026-11-29"], ["neq", "activity_date", "2026-11-23"]
    ]);

    // kuran: 10*2 = 20, namaz: 20*1 = 20 → 40 points
    expect(app.text("ogrenciBuyukPuan")).toBe("40");
    expect(app.text("ogrenciPuanKirilimi")).toBe("Çetele: 40 · Ödev: +0 · Not: +0");
    expect(app.text("ogrenciRozet")).toBe("🔥 İstikrarlı Öğrenci");
    // student stays on the tracker; the popup offers an optional jump to Gelişimim
    expect(app.visible("ogrCeteleKart")).toBe(true);
    expect(app.visible("ogrGelisimKart")).toBe(false);
    expect(app.text("trackerDirtyIndicator")).toBe("Tüm değişiklikler kayıtlı");
    expect(app.byId("trackerSaveBtn").disabled).toBe(false);
    expect(app.byId("trackerSuccessPopup").style.display).toBe("flex");
    expect(app.text("popupDesc")).toContain("23.11.2026 – 29.11.2026 haftası");
    app.call("closeTrackerPopup");
    expect(app.byId("trackerSuccessPopup").style.display).toBe("none");
  });

  it("merges older daily rows of the same week into one weekly row", async () => {
    app = await studentApp({ seed: seedWith({ daily_activity_logs: [
      { id: "l1", student_id: "stu-ali", activity_key: "kuran", amount: 2, activity_date: "2026-11-23" },
      { id: "l2", student_id: "stu-ali", activity_key: "kuran", amount: 3, activity_date: "2026-11-25" }
    ] }) });
    expect(app.byId("act_kuran").value).toBe("5");
    await app.call("gunlukKaydet");
    const rows = app.fake.rows("daily_activity_logs").filter(r => r.student_id === "stu-ali" && r.activity_key === "kuran");
    expect(rows.map(r => [r.activity_date, r.amount])).toEqual([["2026-11-23", 5]]);
  });

  it("clamps negative/invalid amounts to 0 and amounts above the weekly cap", async () => {
    app = await studentApp();
    app.byId("act_kuran").value = "-4";
    app.byId("act_namaz").value = "500";
    await app.call("gunlukKaydet");
    const up = app.fake.queries({ table: "daily_activity_logs", op: "upsert" }).at(-1);
    expect(up.payload.map(r => r.amount)).toEqual([0, 35]);
  });

  it("shows an error toast when saving fails", async () => {
    app = await studentApp();
    app.fake.failNext("daily_activity_logs", "RLS denied", "upsert");
    await app.call("gunlukKaydet");
    expect(app.text("toastBanner")).toBe("Kaydedilemedi: RLS denied");
    expect(app.visible("ogrCeteleKart")).toBe(true);
  });

  it("does nothing without a logged-in student", async () => {
    app = await teacherApp();
    await app.call("gunlukKaydet");
    expect(app.fake.queries({ table: "daily_activity_logs", op: "upsert" })).toEqual([]);
  });
});

describe("week navigation for the tracker", () => {
  it("selectWeekDay jumps to that week's Monday and reloads its data", async () => {
    app = await studentApp({ seed: seedWith({ daily_activity_logs: [
      { student_id: "stu-ali", activity_key: "kuran", amount: 8, activity_date: "2026-11-16" }
    ] }) });
    expect(app.byId("act_kuran").value).toBe("0");
    await app.call("selectWeekDay", "2026-11-18");
    await app.flush();
    expect(app.byId("aktiviteTarihi").value).toBe("2026-11-16");
    expect(app.byId("act_kuran").value).toBe("8");
    expect(app.text("weekDaysPicker")).toContain("Arşiv Haftası");
    expect(app.text("weekDaysPicker")).toContain("Bu Haftaya Dön");
  });

  it("the current week is marked active and has no 'next week' button", async () => {
    app = await studentApp();
    const txt = app.text("weekDaysPicker");
    expect(txt).toContain("Aktif Hafta");
    expect(txt).toContain("← Önceki Hafta");
    expect(txt).not.toContain("Sonraki Hafta");
  });
});

describe("student progress (Gelişimim)", () => {
  it("computes weekly points from tracker + homework + notes and goal percentages", async () => {
    app = await studentApp({ seed: seedWith({
      daily_activity_logs: [
        { student_id: "stu-ali", activity_key: "kuran", amount: 10, activity_date: "2026-11-23" },
        { student_id: "stu-ali", activity_key: "namaz", amount: 50, activity_date: "2026-11-23" } // capped at 35 points
      ],
      student_activity_targets: [
        { id: "t1", student_id: "stu-ali", activity_key: "kuran", weekly_target: 20 },
        { id: "t2", student_id: "stu-ali", activity_key: "namaz", weekly_target: 35 }
      ],
      homework_submissions: [
        { id: "s1", student_id: "stu-ali", homework_id: "h1", teacher_points: 15, status: "reviewed", submitted_at: "2026-11-24T10:00:00Z" },
        { id: "s2", student_id: "stu-ali", homework_id: "h2", teacher_points: 99, status: "reviewed", submitted_at: "2026-10-01T10:00:00Z" } // other month
      ],
      memory_records: [
        { id: "n1", student_id: "stu-ali", title: "Not", content: "Aferin", points: 5, created_at: "2026-11-24T08:00:00Z" }
      ]
    }) });
    // çetele 20 + 35 = 55; ödev 15; not 5 → 75
    expect(app.text("ogrenciBuyukPuan")).toBe("75");
    expect(app.text("ogrenciPuanKirilimi")).toBe("Çetele: 55 · Ödev: +15 · Not: +5");
    // kuran 10/20 = 50%, namaz 50/35 → 100% → avg 75
    expect(app.text("ogrenciBuyukYuzde")).toBe("%75");
    expect(app.text("ogrenciRozet")).toBe("⭐ Gelişim Yıldızı");
    expect(app.text("ogrenciYuzdeMesaji")).toBe("Güzel ilerleme! Biraz daha gayretle zirveye 💪");
    expect(app.text("ogrenciHedefler")).toContain("Kur'an Okuma");
    expect(app.text("ogrenciHedefler")).toContain("%50");
    // monthly: point cap is max_points × 4 (=140) so all 50 namaz count: 20 + 50 + 15 + 5 = 90.
    // The October homework (99 points) is outside the month.
    expect(app.text("ogrenciAylikPuan")).toBe("90");
    expect(app.text("ogrenciAylikPuanKirilimi")).toBe("Çetele: 70 · Ödev: +15 · Not: +5");
  });

  it("shows the streak from tracker dates and an empty-goal message", async () => {
    app = await studentApp({ seed: seedWith({ daily_activity_logs: [
      { student_id: "stu-ali", activity_key: "kuran", amount: 1, activity_date: "2026-11-25" },
      { student_id: "stu-ali", activity_key: "kuran", amount: 1, activity_date: "2026-11-24" }
    ] }) });
    expect(app.text("ogrenciSeri")).toBe("2 hafta / gün");
    expect(app.text("ogrenciHedefler")).toBe("Henüz sana atanmış haftalık hedef bulunmuyor.");
  });
});

describe("resetTracking (teacher 'Sıfırla' page)", () => {
  it("test mode only checks the connection", async () => {
    app = await teacherApp();
    await app.call("resetTracking", "test");
    expect(app.text("resetMessage")).toBe("✅ Sıfırlama sistemi ve veritabanı bağlantısı sorunsuz çalışıyor.");
  });

  it("daily mode deletes all tracker rows after confirm", async () => {
    app = await teacherApp({ seed: seedWith({ daily_activity_logs: [
      { student_id: "stu-ali", activity_key: "kuran", amount: 1, activity_date: "2026-11-25" }
    ] }) });
    await app.call("resetTracking", "daily");
    expect(app.fake.rows("daily_activity_logs")).toEqual([]);
    expect(app.text("resetMessage")).toBe("✅ Tüm günlük çeteleler sıfırlandı.");
  });

  it("targets and homeworks modes delete their tables", async () => {
    app = await teacherApp({ seed: seedWith({
      student_activity_targets: [{ id: "t1", student_id: "stu-ali", activity_key: "kuran", weekly_target: 5 }],
      student_target_assignments: [{ id: "a1", student_id: "stu-ali" }],
      homeworks: [{ id: "h1", student_id: "stu-ali", title: "Ödev" }],
      homework_submissions: [{ id: "s1", homework_id: "h1", student_id: "stu-ali" }]
    }) });
    await app.call("resetTracking", "targets");
    expect(app.text("resetMessage")).toBe("✅ Tüm haftalık hedefler sıfırlandı.");
    await app.call("resetTracking", "homeworks");
    expect(app.text("resetMessage")).toBe("✅ Tüm ödevler ve gönderiler sıfırlandı.");
    for (const t of ["student_activity_targets", "student_target_assignments", "homeworks", "homework_submissions"]) {
      expect(app.fake.rows(t), t).toEqual([]);
    }
  });

  it("cancelling keeps the data", async () => {
    app = await teacherApp({ confirm: false, seed: seedWith({ daily_activity_logs: [
      { student_id: "stu-ali", activity_key: "kuran", amount: 1, activity_date: "2026-11-25" }
    ] }) });
    await app.call("resetTracking", "daily");
    expect(app.text("resetMessage")).toBe("İptal edildi.");
    expect(app.fake.rows("daily_activity_logs").length).toBe(1);
  });
});
