// Regression guard ("smoke sweep"): with a realistic data set in every table, open every page as a
// teacher, as the main teacher and as a student. A page fails when
//   • the app throws (inline handler / async error reported by jsdom), or
//   • it shows broken template output such as "undefined", "NaN", "null" or "[object Object]".
// New pages added to TEACHER_PAGE_ORDER / STUDENT_PAGE_ORDER are picked up automatically.
import { describe, it, expect, afterEach } from "vitest";
import { teacherApp, studentApp, appErrors, baseSeed, MAIN_TEACHER, TEACHER, STUDENT_USER } from "../helpers/fixtures.js";

let app;
afterEach(() => {
  app?.close();
  app = null;
});

export function richSeed() {
  return baseSeed({ tables: {
    daily_activity_logs: [
      { id: "l1", student_id: "stu-ali", activity_key: "kuran", amount: 4, activity_date: "2026-11-24" },
      { id: "l2", student_id: "stu-ali", activity_key: "namaz", amount: 5, activity_date: "2026-11-25" },
      { id: "l3", student_id: "stu-ayse", activity_key: "kuran", amount: 2, activity_date: "2026-11-03" },
      { id: "l4", student_id: "stu-ali", activity_key: "silinmis_etkinlik", amount: 1, activity_date: "2026-11-24" } // activity no longer exists
    ],
    student_activity_targets: [
      { id: "t1", student_id: "stu-ali", activity_key: "kuran", weekly_target: 8 },
      { id: "t2", student_id: "stu-ayse", activity_key: "namaz", weekly_target: 35 }
    ],
    student_target_assignments: [
      { id: "ta1", student_id: "stu-ali", activity_key: "kuran", target_amount: 8, start_date: "2026-11-23", end_date: "2026-11-29" }
    ],
    homeworks: [
      { id: "h1", student_id: "stu-ali", title: "Fatiha", description: "Oku", assigned_at: "2026-11-20T08:00:00Z", due_date: "2026-11-27" },
      { id: "h2", student_id: "stu-ali", title: "İhlas", description: null, assigned_at: "2026-11-21T08:00:00Z", due_date: "2026-11-22" },
      { id: "h3", student_id: "stu-ali", title: "Kevser", description: "", assigned_at: "2026-11-22T08:00:00Z" },
      { id: "h4", student_id: "stu-ayse", title: "Nas", description: "Ezber", assigned_at: "2026-11-23T08:00:00Z", due_date: null }
    ],
    homework_submissions: [
      { id: "s1", homework_id: "h1", student_id: "stu-ali", answer_text: "Yaptım", status: "submitted", submitted_at: "2026-11-24T09:00:00Z" },
      { id: "s2", homework_id: "h2", student_id: "stu-ali", answer_text: "Tamam", status: "reviewed", teacher_points: 4, teacher_note: "Aferin", submitted_at: "2026-11-23T09:00:00Z" },
      { id: "s3", homework_id: "h4", student_id: "stu-ayse", answer_text: "Bitti", status: "revision_requested", teacher_note: "Tekrar oku", submitted_at: "2026-11-24T11:00:00Z" }
    ],
    memory_records: [
      { id: "n1", student_id: "stu-ali", title: "Tecvid", content: "Güzel", points: 2, created_at: "2026-11-24T10:00:00Z" },
      { id: "n2", student_id: "stu-ayse", title: "Dikkat", content: "Gelişiyor", points: null, created_at: "2026-11-10T10:00:00Z" }
    ],
    lesson_sessions: [
      { id: "ls1", lesson_date: "2026-11-22", title: "Elif Ba", topic_covered: "Harfler", attendance: { "stu-ali": "Katıldı", "stu-ayse": "Geç Geldi" }, created_at: "2026-11-22T10:00:00Z" },
      { id: "ls2", lesson_date: "2026-11-15", title: "Siyer", topic_covered: "Hicret", attendance: {}, created_at: "2026-11-15T10:00:00Z" }
    ],
    lesson_materials: [
      { id: "m1", title: "Harfler", description: "[Tarih: 2026-11-20] Elif, Be, Te", created_at: "2026-11-20T10:00:00Z" }
    ],
    memorization_items: [
      { id: "stu-ali__fil", student_id: "stu-ali", category: "Namaz Sure/Dua", title: "Fil Suresi", arabic_level: 3.5, arabic_last_date: "2026-11-20", turkish_level: 2 },
      { id: "stu-ali__yasin", student_id: "stu-ali", category: "Özel Eklenen", title: "Yasin Suresi", arabic_level: 1 }
    ],
    teacher_classes: [{ id: "c1", teacher_id: TEACHER.id, name: "Hafızlık", created_at: "2026-01-01" }],
    class_students: [{ id: "cs1", class_id: "c1", student_id: "stu-ali" }]
  } });
}

// Text a user should never see. Checked word-wise so that e.g. "Nullam" would not match.
const BROKEN_OUTPUT = /\bundefined\b|\bNaN\b|\[object Object\]|\bnull\b|Invalid Date/;

function visibleText(doc) {
  const win = doc.defaultView;
  const walker = doc.createTreeWalker(doc.body, win.NodeFilter.SHOW_TEXT);
  const parts = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    let el = n.parentElement;
    let hidden = false;
    while (el && el !== doc.body) {
      if (el.tagName === "SCRIPT" || el.tagName === "STYLE" || el.hidden || el.style.display === "none") { hidden = true; break; }
      el = el.parentElement;
    }
    if (!hidden && n.textContent.trim()) parts.push(n.textContent.trim());
  }
  // also check values the app writes into form controls
  doc.querySelectorAll("input:not([type=hidden]), textarea, select").forEach(i => {
    if (i.value && BROKEN_OUTPUT.test(i.value)) parts.push(`#${i.id || i.name || i.tagName}=${i.value}`);
  });
  return parts;
}

function brokenFragments(doc) {
  return visibleText(doc).filter(t => BROKEN_OUTPUT.test(t));
}

describe("every teacher page renders cleanly with real-looking data", () => {
  for (const user of [TEACHER, MAIN_TEACHER]) {
    it(`${user === TEACHER ? "teacher" : "main teacher"}: all pages`, async () => {
      app = await teacherApp({ seed: richSeed(), user });
      const pages = app.g("TEACHER_PAGE_ORDER").filter(p => !p.mainOnly || user === MAIN_TEACHER);
      expect(pages.length).toBeGreaterThan(10);
      for (const p of pages) {
        await app.call("teacherTab", p.key);
        await app.flush();
        expect(appErrors(app), `errors on page ${p.key}`).toEqual([]);
        expect(app.log.alerts, `alerts on page ${p.key}`).toEqual([]);
        expect(brokenFragments(app.document), `broken text on page ${p.key}`).toEqual([]);
        expect(app.window.location.hash).toBe(`#o/${p.key}`);
      }
    });
  }

  it("teacher: every page also renders with an active class selected", async () => {
    app = await teacherApp({ seed: richSeed() });
    await app.call("selectClassFromManager", "c1");
    for (const p of app.g("TEACHER_PAGE_ORDER").filter(x => !x.mainOnly)) {
      await app.call("teacherTab", p.key);
      await app.flush();
      expect(appErrors(app), `errors on page ${p.key}`).toEqual([]);
      expect(brokenFragments(app.document), `broken text on page ${p.key}`).toEqual([]);
    }
  });

  it("teacher: every page renders on an empty database", async () => {
    app = await teacherApp({ seed: baseSeed({ tables: { students: [], activity_settings: [] } }) });
    for (const p of app.g("TEACHER_PAGE_ORDER").filter(x => !x.mainOnly)) {
      await app.call("teacherTab", p.key);
      await app.flush();
      expect(appErrors(app), `errors on page ${p.key}`).toEqual([]);
      expect(brokenFragments(app.document), `broken text on page ${p.key}`).toEqual([]);
    }
  });

  it("teacher: the student detail card and all its sections render cleanly", async () => {
    app = await teacherApp({ seed: richSeed() });
    await app.call("teacherTab", "ogrenciler");
    for (const section of [null, "odevler", "hedefler", "dosya"]) {
      await app.call("openStudentActionCard", "stu-ali", section);
      await app.flush();
      expect(appErrors(app), `card section ${section}`).toEqual([]);
      expect(brokenFragments(app.document), `card section ${section}`).toEqual([]);
    }
  });
});

describe("every student page renders cleanly with real-looking data", () => {
  it("student: all pages", async () => {
    app = await studentApp({ seed: richSeed(), user: STUDENT_USER });
    const pages = app.g("STUDENT_PAGE_ORDER");
    expect(pages.length).toBeGreaterThan(5);
    for (const p of pages) {
      app.call("ogrenciTab", p.key);
      await app.flush();
      expect(appErrors(app), `errors on page ${p.key}`).toEqual([]);
      expect(app.log.alerts, `alerts on page ${p.key}`).toEqual([]);
      expect(brokenFragments(app.document), `broken text on page ${p.key}`).toEqual([]);
      expect(app.window.location.hash).toBe(`#s/${p.key}`);
    }
  });

  it("student without any data: all pages", async () => {
    app = await studentApp({ seed: baseSeed(), user: STUDENT_USER });
    for (const p of app.g("STUDENT_PAGE_ORDER")) {
      app.call("ogrenciTab", p.key);
      await app.flush();
      expect(appErrors(app), `errors on page ${p.key}`).toEqual([]);
      expect(brokenFragments(app.document), `broken text on page ${p.key}`).toEqual([]);
    }
  });
});

describe("the app survives a backend outage", () => {
  it("teacher pages render when every query fails", async () => {
    app = await teacherApp({ seed: richSeed() });
    // From here on, every request errors (e.g. network down / RLS misconfiguration).
    const tables = Object.keys(richSeed().tables);
    for (const p of app.g("TEACHER_PAGE_ORDER").filter(x => !x.mainOnly)) {
      tables.forEach(t => app.fake.failNext(t, "network down"));
      await app.call("teacherTab", p.key);
      await app.flush();
      expect(appErrors(app), `errors on page ${p.key}`).toEqual([]);
    }
  });

  it("student pages render when every query fails", async () => {
    app = await studentApp({ seed: richSeed(), user: STUDENT_USER });
    const tables = Object.keys(richSeed().tables);
    for (const p of app.g("STUDENT_PAGE_ORDER")) {
      tables.forEach(t => app.fake.failNext(t, "network down"));
      app.call("ogrenciTab", p.key);
      await app.flush();
      expect(appErrors(app), `errors on page ${p.key}`).toEqual([]);
    }
  });
});
