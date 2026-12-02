import { describe, it, expect, afterEach } from "vitest";
import { teacherApp, appErrors, baseSeed, MAIN_TEACHER } from "../helpers/fixtures.js";

let app;
afterEach(() => {
  if (app) expect(appErrors(app)).toEqual([]);
  app?.close();
  app = null;
});

const TEMPLATE_KEY = "gelisim_takip_haftalik_sablon_v1";

async function openTargets(opts) {
  app = await teacherApp(opts);
  await app.call("teacherTab", "hedefler");
  await app.flush();
}

describe("weekly targets (Hedefler)", () => {
  it("target activity select lists active activities with point info", async () => {
    await openTargets();
    expect(Array.from(app.byId("targetActivity").options).map(o => o.textContent)).toEqual([
      "Kur'an Okuma (sayfa · +2p)",
      "Namaz (vakit · +1p · Maks: 35p · GünMaks: 35 · Haftalık Maks: 35)"
    ]);
  });

  it("validates activity, amount and dates", async () => {
    await openTargets();
    app.set("targetAmount", "0");
    await app.call("saveStudentTarget");
    expect(app.text("targetMessage")).toBe("Lütfen etkinlik ve geçerli bir hedef miktarı girin.");
    app.set("targetAmount", "5");
    app.set("targetEndDate", "2026-11-01");
    await app.call("saveStudentTarget");
    expect(app.text("targetMessage")).toBe("Lütfen geçerli başlangıç ve bitiş tarihi seçin.");
  });

  it("single student: writes an assignment + recurring weekly target and lists it", async () => {
    await openTargets();
    app.set("targetScopeType", "single");
    app.set("targetStudent", "stu-ayse");
    app.set("targetActivity", "kuran");
    app.set("targetAmount", "20");
    await app.call("saveStudentTarget");
    expect(app.fake.rows("student_target_assignments")).toEqual([expect.objectContaining({
      student_id: "stu-ayse", activity_key: "kuran", weekly_target: 20, start_date: "2026-11-23", end_date: "2026-11-29"
    })]);
    expect(app.fake.rows("student_activity_targets")).toEqual([expect.objectContaining({
      student_id: "stu-ayse", activity_key: "kuran", weekly_target: 20
    })]);
    expect(app.text("targetMessage")).toBe("✅ Öğrenci hedefi kaydedildi!");
    expect(app.byId("targetAmount").value).toBe("");
    expect(app.text("targetHistory")).toContain("Ayşe Kaya — Kur'an Okuma");
  });

  it("saving again for the same student+activity updates instead of duplicating", async () => {
    await openTargets({ seed: baseSeed({ tables: { student_activity_targets: [
      { id: "t1", student_id: "stu-ali", activity_key: "kuran", weekly_target: 5 }
    ] } }) });
    app.set("targetStudent", "stu-ali");
    app.set("targetActivity", "kuran");
    app.set("targetAmount", "12");
    await app.call("saveStudentTarget");
    expect(app.fake.rows("student_activity_targets").map(r => r.weekly_target)).toEqual([12]);
  });

  it("bulk scopes: all / grade / level", async () => {
    const seed = baseSeed();
    seed.tables.students.push({ id: "stu-can", user_id: "user-can", full_name: "Can Er", grade: 5, quran_level: "Tecvid" });
    seed.tables.class_students.push({ id: "cs-can", class_id: "cls-5a", student_id: "stu-can" });
    await openTargets({ seed });
    app.set("targetActivity", "namaz");
    app.set("targetAmount", "10");

    app.set("targetScopeType", "all");
    await app.call("saveStudentTarget");
    expect(app.text("targetMessage")).toBe("✅ Hedef 3 öğrenciye toplu olarak atandı!");

    app.set("targetAmount", "10");
    app.set("targetScopeType", "grade");
    app.set("targetGrade", "5");
    await app.call("saveStudentTarget");
    expect(app.text("targetMessage")).toBe("✅ Hedef 1 öğrenciye toplu olarak atandı!");

    app.set("targetAmount", "10");
    app.set("targetScopeType", "level");
    app.set("targetLevel", "Kur'an");
    await app.call("saveStudentTarget");
    expect(app.fake.rows("student_target_assignments").at(-1).student_id).toBe("stu-ayse");

    app.set("targetAmount", "10");
    app.set("targetGrade", "6");
    app.set("targetScopeType", "grade");
    await app.call("saveStudentTarget");
    expect(app.text("targetMessage")).toBe("Hedef atanacak öğrenci bulunamadı.");
  });

  it("targetScopeChanged shows the matching selector", async () => {
    await openTargets();
    for (const [scope, vis] of Object.entries({ single: [1, 0, 0], grade: [0, 1, 0], level: [0, 0, 1], all: [0, 0, 0] })) {
      app.set("targetScopeType", scope);
      app.call("targetScopeChanged");
      expect(["targetStudent", "targetGrade", "targetLevel"].map(id => app.byId(id).style.display === "block" ? 1 : 0), scope).toEqual(vis);
    }
  });

  it("reports DB errors", async () => {
    await openTargets();
    app.set("targetStudent", "stu-ali");
    app.set("targetActivity", "kuran");
    app.set("targetAmount", "5");
    app.fake.failNext("student_target_assignments", "denied", "insert");
    await app.call("saveStudentTarget");
    expect(app.text("targetMessage")).toBe("Hedef kaydedilemedi: denied");
    app.fake.failNext("student_activity_targets", "denied2", "upsert");
    await app.call("saveStudentTarget");
    expect(app.text("targetMessage")).toBe("Aktif hedef güncellenemedi: denied2");
  });

  it("update and delete a recurring target from the history list", async () => {
    await openTargets({ seed: baseSeed({ tables: {
      student_activity_targets: [{ id: "t1", student_id: "stu-ali", activity_key: "kuran", weekly_target: 5 }],
      student_target_assignments: [{ id: "a1", student_id: "stu-ali", activity_key: "kuran", weekly_target: 5 }]
    } }) });
    const input = app.$("#targetHistory input[type=number]");
    expect(input.value).toBe("5");
    input.value = "9";
    app.$$("#targetHistory button").find(b => b.textContent.includes("Güncelle")).click();
    await app.flush();
    expect(app.fake.rows("student_activity_targets")[0].weekly_target).toBe(9);
    expect(app.text("toastBanner")).toBe("✅ Haftalık tekrarlayan hedef güncellendi!");

    app.$$("#targetHistory button").find(b => b.textContent.includes("Kaldır")).click();
    await app.flush();
    expect(app.fake.rows("student_activity_targets")).toEqual([]);
    expect(app.fake.rows("student_target_assignments")).toEqual([]);
    expect(app.text("targetHistory")).toBe("Seçili kapsamda henüz aktif tekrarlayan hedef yok.");
  });

  it("updateRecurringTarget rejects non-positive values", async () => {
    await openTargets({ seed: baseSeed({ tables: { student_activity_targets: [
      { id: "t1", student_id: "stu-ali", activity_key: "kuran", weekly_target: 5 }
    ] } }) });
    const input = app.$("#targetHistory input[type=number]");
    input.value = "0";
    await app.call("updateRecurringTarget", "stu-ali", "kuran", input.id);
    expect(app.log.alerts).toContain("Lütfen 0'dan büyük geçerli bir haftalık hedef miktarı girin.");
    expect(app.fake.rows("student_activity_targets")[0].weekly_target).toBe(5);
  });
});

describe("weekly target template (localStorage)", () => {
  it("save: uses the weekly cap or the entered/default amount per activity", async () => {
    await openTargets();
    expect(app.text("weeklyTemplateInfo")).toBe("Henüz kayıtlı standart haftalık şablon yok.");
    await app.call("saveWeeklyTemplate");
    const tpl = JSON.parse(app.window.localStorage.getItem(TEMPLATE_KEY));
    expect(tpl.savedAt).toBe("25.11.2026");
    expect(tpl.items).toEqual([
      { activity_key: "kuran", activity_name: "Kur'an Okuma", default_weekly_target: 7 },
      { activity_key: "namaz", activity_name: "Namaz", default_weekly_target: 35 }
    ]);
    expect(app.text("targetMessage")).toBe("✅ Standart haftalık hedef şablonu kaydedildi!");
    expect(app.text("weeklyTemplateInfo")).toContain("2 etkinlik");
  });

  it("apply: requires a saved template", async () => {
    await openTargets();
    await app.call("applyWeeklyTemplate");
    expect(app.text("targetMessage")).toBe("Önce 'Mevcut Ayarlardan Şablon Kaydet' butonuna basın.");
  });

  it("apply: assigns every template item to every student in scope", async () => {
    await openTargets({ localStorage: { [TEMPLATE_KEY]: { savedAt: "x", items: [
      { activity_key: "kuran", activity_name: "Kur'an Okuma", default_weekly_target: 14 }
    ] } } });
    app.set("targetScopeType", "all");
    await app.call("applyWeeklyTemplate");
    expect(app.text("targetMessage")).toBe("✅ Şablon 2 öğrenciye (1 hedef) uygulandı!");
    expect(app.fake.rows("student_activity_targets").map(r => [r.student_id, r.weekly_target])).toEqual([
      ["stu-ali", 14], ["stu-ayse", 14]
    ]);
  });
});

describe("activity definitions & points (Puan Ayarları)", () => {
  // Puan ayarları tüm sınıfları etkiler: yalnızca yöneticiye açık.
  async function openPoints(opts) {
    app = await teacherApp({ user: MAIN_TEACHER, ...(opts || {}) });
    await app.call("teacherTab", "puanlar");
    await app.flush();
  }

  it("lists active activities with their inputs", async () => {
    await openPoints();
    expect(app.byId("puan_kuran").value).toBe("2");
    expect(app.byId("maxpuan_namaz").value).toBe("35");
    expect(app.byId("maxhafta_namaz").value).toBe("35");
    expect(app.byId("puan_eski")).toBe(null);
    expect(app.text("dynamicActivitySettingsList")).toContain("Sınırsız puan");
  });

  it("saveActivityPoints stores edited values for all activities", async () => {
    await openPoints();
    app.byId("puan_kuran").value = "3";
    app.byId("maxpuan_kuran").value = "60";
    app.byId("maxhafta_kuran").value = "40";
    await app.call("saveActivityPoints");
    expect(app.fake.rows("activity_settings").find(a => a.activity_key === "kuran")).toMatchObject({
      points_per_unit: 3, max_points: 60, max_amount: 40, max_weekly_amount: 40, is_active: true
    });
    expect(app.text("puanMesaj")).toBe("✅ Tüm puan, tavan puan ve haftalık/günlük adet limitleri kaydedildi!");
  });

  it("saveActivityPoints rejects negative values", async () => {
    await openPoints();
    app.byId("puan_kuran").value = "-1";
    await app.call("saveActivityPoints");
    expect(app.text("puanMesaj")).toBe("Kur'an Okuma için geçerli değerler girin.");
  });

  it("creates a new activity with a slugified key", async () => {
    await openPoints();
    app.call("toggleNewActivityForm");
    expect(app.byId("newActivityFormBox").style.display).toBe("block");
    expect(app.byId("newActivityMaxWeeklyAmount").value).toBe("2");
    app.set("newActivityName", "Kitap Okuma Saati");
    app.set("newActivityUnit", "dakika");
    app.set("newActivityPoints", "0.5");
    await app.call("saveCustomActivityDefinition");
    expect(app.fake.rows("activity_settings").find(a => a.activity_key === "kitap_okuma_saati")).toMatchObject({
      activity_name: "Kitap Okuma Saati", unit: "dakika", points_per_unit: 0.5, max_weekly_amount: 2, is_active: true
    });
    expect(app.text("puanMesaj")).toBe('✅ "Kitap Okuma Saati" hedefi kaydedildi!');
    expect(app.byId("newActivityFormBox").style.display).toBe("none");
    expect(app.byId("puan_kitap_okuma_saati")).toBeTruthy();
  });

  it("validates the new activity form", async () => {
    await openPoints();
    app.call("toggleNewActivityForm");
    await app.call("saveCustomActivityDefinition");
    expect(app.text("customActivityMsg")).toBe("Lütfen bir hedef adı yazın.");
    app.set("newActivityName", "X");
    app.set("newActivityPoints", "-2");
    await app.call("saveCustomActivityDefinition");
    expect(app.text("customActivityMsg")).toBe("Tüm puan ve adet değerleri 0 veya daha büyük olmalıdır.");
  });

  it("edits an existing activity through the edit button", async () => {
    await openPoints();
    app.$$("#dynamicActivitySettingsList button").find(b => b.getAttribute("onclick") === "startEditActivity('namaz')").click();
    expect(app.byId("editingActivityKey").value).toBe("namaz");
    expect(app.text("activityFormTitle")).toBe("✏️ Hedef Türünü ve Limitlerini Düzenle");
    app.set("newActivityName", "Vakit Namazı");
    await app.call("saveCustomActivityDefinition");
    const rows = app.fake.rows("activity_settings").filter(a => a.activity_key === "namaz");
    expect(rows.length).toBe(1);
    expect(rows[0].activity_name).toBe("Vakit Namazı");
  });

  it("deletes an activity; falls back to deactivation when delete is refused", async () => {
    await openPoints();
    app.$$("#dynamicActivitySettingsList button").find(b => b.dataset.akey === "kuran").click();
    await app.flush();
    expect(app.fake.rows("activity_settings").some(a => a.activity_key === "kuran")).toBe(false);
    expect(app.text("puanMesaj")).toBe('🗑️ "Kur\'an Okuma" hedefi kaldırıldı.');

    app.fake.failNext("activity_settings", "FK: logs reference it", "delete");
    await app.call("deleteActivityDefinition", "namaz", "Namaz");
    expect(app.fake.rows("activity_settings").find(a => a.activity_key === "namaz").is_active).toBe(false);
    expect(app.byId("puan_namaz")).toBe(null);
  });

  it("retries the upsert without max_weekly_amount on old databases", async () => {
    await openPoints();
    app.fake.failNext("activity_settings", 'column "max_weekly_amount" does not exist', "upsert");
    app.byId("puan_kuran").value = "4";
    await app.call("saveActivityPoints");
    const ups = app.fake.queries({ table: "activity_settings", op: "upsert" });
    expect(ups[1].payload).not.toHaveProperty("max_weekly_amount");
    expect(app.text("puanMesaj")).toContain("✅");
  });
});
