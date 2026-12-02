// Shared weekly-history calculation (student "Gelişimim" + teacher reports + student card).
// Fixed now: Wed 2026-11-25 → current week 2026-11-23 .. 2026-11-29
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { loadApp } from "../helpers/loadApp.js";

let app;
beforeAll(async () => { app = await loadApp(); });
afterAll(() => app.close());

const ACTS = [
  { activity_key: "kuran", activity_name: "Kur'an Okuma", unit: "sayfa", points_per_unit: 2, max_points: 0 },
  { activity_key: "namaz", activity_name: "Namaz", unit: "vakit", points_per_unit: 1, max_points: 35 }
];

const data = (over = {}) => ({
  activities: ACTS, logs: [], targets: [], snapshots: [], subs: [], notes: [], ...over
});

// Objects come from the jsdom realm; JSON round-trip gives plain values for deep equality.
const history = (sid, d, opts) => JSON.parse(JSON.stringify(app.call("computeStudentWeeklyHistory", sid, d, opts)));

describe("computeStudentWeeklyHistory", () => {
  it("always lists the current week, even without any record", () => {
    const h = history("s1", data());
    expect(h).toHaveLength(1);
    expect(h[0]).toMatchObject({ min: "2026-11-23", max: "2026-11-29", isThisWeek: true, hasLogs: false, weekPct: 0, totalPts: 0 });
  });

  it("groups logs by Monday–Sunday week, newest first, and never moves Sunday into the next week", () => {
    const h = history("s1", data({
      logs: [
        { student_id: "s1", activity_key: "kuran", amount: 2, activity_date: "2026-11-22" }, // Sunday → week of 16th
        { student_id: "s1", activity_key: "kuran", amount: 3, activity_date: "2026-11-16" }, // Monday, same week
        { student_id: "s1", activity_key: "kuran", amount: 1, activity_date: "2026-11-23" }  // Monday → current week
      ]
    }));
    expect(h.map(w => w.min)).toEqual(["2026-11-23", "2026-11-16"]);
    expect(h[0].items[0].amount).toBe(1);
    expect(h[1].items[0]).toMatchObject({ amount: 5, pts: 10 });
  });

  it("ignores other students' rows and zero amounts", () => {
    const h = history("s1", data({
      logs: [
        { student_id: "s2", activity_key: "kuran", amount: 9, activity_date: "2026-11-24" },
        { student_id: "s1", activity_key: "namaz", amount: 0, activity_date: "2026-11-24" }
      ],
      subs: [{ student_id: "s2", teacher_points: 7, submitted_at: "2026-11-24T09:00:00Z" }]
    }));
    expect(h[0]).toMatchObject({ hasLogs: false, totalPts: 0, odevPts: 0 });
  });

  it("computes points, homework / note points and goal % exactly like the student table", () => {
    const [w] = history("s1", data({
      logs: [
        { student_id: "s1", activity_key: "kuran", amount: 4, activity_date: "2026-11-23" },
        { student_id: "s1", activity_key: "namaz", amount: 40, activity_date: "2026-11-23" }
      ],
      targets: [
        { student_id: "s1", activity_key: "kuran", weekly_target: 8 },
        { student_id: "s1", activity_key: "namaz", weekly_target: 35 }
      ],
      subs: [{ student_id: "s1", teacher_points: 3, submitted_at: "2026-11-24T09:00:00Z" }],
      notes: [
        { student_id: "s1", points: 2, created_at: "2026-11-25T09:00:00Z" },
        { student_id: "s1", points: 5, created_at: "2026-11-10T09:00:00Z" } // other week
      ]
    }));
    expect(w.items.find(i => i.key === "kuran")).toMatchObject({ amount: 4, pts: 8, target: 8, pct: 50 });
    expect(w.items.find(i => i.key === "namaz")).toMatchObject({ amount: 40, pts: 35, target: 35, pct: 100 }); // capped
    expect(w).toMatchObject({ cetelePts: 43, odevPts: 3, notPts: 2, totalPts: 48, weekPct: 75 });
  });

  it("counts a target with no record that week as 0%", () => {
    const [w] = history("s1", data({
      logs: [{ student_id: "s1", activity_key: "kuran", amount: 8, activity_date: "2026-11-23" }],
      targets: [
        { student_id: "s1", activity_key: "kuran", weekly_target: 8 },
        { student_id: "s1", activity_key: "namaz", weekly_target: 10 }
      ]
    }));
    expect(w.weekPct).toBe(50);
  });

  it("uses the week's own target snapshot for past weeks, the live target for the current week", () => {
    const d = data({
      logs: [
        { student_id: "s1", activity_key: "kuran", amount: 4, activity_date: "2026-11-09" },
        { student_id: "s1", activity_key: "kuran", amount: 4, activity_date: "2026-11-16" },
        { student_id: "s1", activity_key: "kuran", amount: 4, activity_date: "2026-11-23" }
      ],
      targets: [{ student_id: "s1", activity_key: "kuran", weekly_target: 16 }], // changed this week
      snapshots: [{ student_id: "s1", week_start: "2026-11-09", activity_key: "kuran", weekly_target: 4 }]
    });
    const byWeek = Object.fromEntries(history("s1", d).map(w => [w.min, w]));
    expect(byWeek["2026-11-23"].items[0]).toMatchObject({ target: 16, pct: 25 });
    expect(byWeek["2026-11-09"].items[0]).toMatchObject({ target: 4, pct: 100 });
    // No snapshot for the 16th → the latest earlier snapshot is still in effect
    expect(byWeek["2026-11-16"].items[0]).toMatchObject({ target: 4, pct: 100 });
  });

  it("a past week older than every snapshot uses the earliest snapshot (the pre-change baseline)", () => {
    const d = data({
      logs: [{ student_id: "s1", activity_key: "kuran", amount: 4, activity_date: "2026-11-02" }],
      targets: [{ student_id: "s1", activity_key: "kuran", weekly_target: 8 }],
      snapshots: [
        { student_id: "s1", week_start: "2026-11-23", activity_key: "kuran", weekly_target: 8 },
        { student_id: "s1", week_start: "2026-11-16", activity_key: "kuran", weekly_target: 4 }
      ]
    });
    const w = history("s1", d).find(x => x.min === "2026-11-02");
    expect(w.items[0]).toMatchObject({ target: 4, pct: 100 });
  });

  it("uses the live target when the student has no snapshot at all", () => {
    const d = data({
      logs: [{ student_id: "s1", activity_key: "kuran", amount: 4, activity_date: "2026-11-02" }],
      targets: [{ student_id: "s1", activity_key: "kuran", weekly_target: 8 }]
    });
    const w = history("s1", d).find(x => x.min === "2026-11-02");
    expect(w.items[0]).toMatchObject({ target: 8, pct: 50 });
    expect(w.hasTargets).toBe(true);
    expect(history("s2", d)[0].hasTargets).toBe(false);
  });

  it("a snapshot with target 0 means 'no target that week'", () => {
    const d = data({
      logs: [{ student_id: "s1", activity_key: "kuran", amount: 4, activity_date: "2026-11-16" }],
      targets: [{ student_id: "s1", activity_key: "kuran", weekly_target: 8 }],
      snapshots: [{ student_id: "s1", week_start: "2026-11-16", activity_key: "kuran", weekly_target: 0 }]
    });
    const w = history("s1", d).find(x => x.min === "2026-11-16");
    expect(w.items[0].target).toBe(0);
    expect(w.weekPct).toBe(0);
  });

  it("with weekStarts, returns exactly those weeks (zero-filled) and drops logs of other weeks", () => {
    const h = history("s1", data({
      logs: [
        { student_id: "s1", activity_key: "kuran", amount: 2, activity_date: "2026-11-17" },
        { student_id: "s1", activity_key: "kuran", amount: 9, activity_date: "2026-10-05" }
      ]
    }), { weekStarts: ["2026-11-23", "2026-11-16", "2026-11-09"] });
    expect(h.map(w => [w.min, w.hasLogs])).toEqual([["2026-11-23", false], ["2026-11-16", true], ["2026-11-09", false]]);
  });
});

describe("renderWeekDetailHtml", () => {
  it("renders the student table layout; the edit button only on request", () => {
    const [w] = app.call("computeStudentWeeklyHistory", "s1", data({
      logs: [{ student_id: "s1", activity_key: "kuran", amount: 4, activity_date: "2026-11-23" }],
      targets: [{ student_id: "s1", activity_key: "kuran", weekly_target: 8 }]
    }));
    const plain = app.call("renderWeekDetailHtml", w);
    expect(plain).toContain("Haftalık Başarı Yüzdesi: <b>%50</b> · Toplam Puan: <b>8</b> (Çetele: 8, Ödev: +0, Not: +0)");
    expect(plain).toContain("Okuma:</b> 4 sayfa (8 puan) · Hedef: <b>4/8</b> (%50)</li>");
    expect(plain).not.toContain("Düzenle");
    expect(app.call("renderWeekDetailHtml", w, { editButton: true })).toContain("Bu Haftanın Çetelesini Düzenle");
  });
});
