// Shared seed data for integration tests. Shapes mirror the columns the app reads.
import { ANA_OGRETMEN_ID, loadApp } from "./loadApp.js";

export const TEACHER = { id: "teacher-1", email: "ogretmen@test.local", password: "ogretmen123" };
export const MAIN_TEACHER = { id: ANA_OGRETMEN_ID, email: "ana@test.local", password: "anaogretmen1" };
export const STUDENT_USER = { id: "user-ali", email: "ali@test.local", password: "ali12345" };
export const STUDENT_USER_2 = { id: "user-ayse", email: "ayse@test.local", password: "ayse12345" };
export const ORPHAN_USER = { id: "user-orphan", email: "orphan@test.local", password: "orphan123" };

export const ACTIVITIES = [
  { activity_key: "kuran", activity_name: "Kur'an Okuma", unit: "sayfa", points_per_unit: 2, max_points: 0, max_amount: 0, max_weekly_amount: 0, is_active: true },
  { activity_key: "namaz", activity_name: "Namaz", unit: "vakit", points_per_unit: 1, max_points: 35, max_amount: 5, max_weekly_amount: 35, is_active: true },
  { activity_key: "eski", activity_name: "Eski Etkinlik", unit: "adet", points_per_unit: 1, max_points: 0, max_amount: 0, max_weekly_amount: 0, is_active: false }
];

export function baseSeed(overrides = {}) {
  const tables = {
    profiles: [
      { id: TEACHER.id, full_name: "Ayşe Öğretmen", role: "teacher" },
      { id: MAIN_TEACHER.id, full_name: "Ana Öğretmen", role: "admin" },
      { id: STUDENT_USER.id, full_name: "Ali Yılmaz", role: "student" },
      { id: STUDENT_USER_2.id, full_name: "Ayşe Kaya", role: "student" }
    ],
    students: [
      { id: "stu-ali", user_id: STUDENT_USER.id, full_name: "Ali Yılmaz", grade: 3, quran_level: "Elif Ba" },
      { id: "stu-ayse", user_id: STUDENT_USER_2.id, full_name: "Ayşe Kaya", grade: 4, quran_level: "Kur'an" }
    ],
    activity_settings: ACTIVITIES.map(a => ({ ...a })),
    daily_activity_logs: [],
    student_activity_targets: [],
    student_target_assignments: [],
    homeworks: [],
    homework_submissions: [],
    memory_records: [],
    lesson_materials: [],
    lesson_sessions: [],
    memorization_items: [],
    // Varsayılan: tek sınıf ("5-A"), iki öğrenci de bu sınıfta, normal öğretmen bu sınıfa yetkili.
    teacher_classes: [{ id: "cls-5a", teacher_id: MAIN_TEACHER.id, name: "5-A", level_label: "", description: "", created_at: "2026-01-01T00:00:00Z" }],
    class_students: [
      { id: "cs-1", class_id: "cls-5a", student_id: "stu-ali" },
      { id: "cs-2", class_id: "cls-5a", student_id: "stu-ayse" }
    ],
    teacher_class_access: [{ teacher_id: TEACHER.id, class_id: "cls-5a" }]
  };
  for (const [k, v] of Object.entries(overrides.tables || {})) tables[k] = v;
  return {
    tables,
    users: overrides.users || [TEACHER, MAIN_TEACHER, STUDENT_USER, STUDENT_USER_2, ORPHAN_USER],
    session: overrides.session || null
  };
}

export const STUDENT_USER_3 = { id: "user-veli", email: "veli@test.local", password: "veli12345" };

/**
 * Haftalık ödev takibi verisi. 5-A: Ali + Ayşe (öğretmen yetkili), 6-B: Veli (öğretmen yetkisiz).
 *   Hafta 23.11.2026: "Yasin Suresi Ezberi" (Ali onaylandı, Ayşe yapmadı),
 *                     "Hadis Ezberi" (Ali düzeltilecek, Ayşe tekrar gönderdi),
 *                     "Matematik Çalışması" (yalnızca 6-B: Veli)
 *   Hafta 16.11.2026: "Kitap Okuma" (Ali onay bekliyor, Ayşe yapmadı)
 */
export function weeklySeed(overrides = {}) {
  const base = baseSeed();
  const t = base.tables;
  t.profiles.push({ id: STUDENT_USER_3.id, full_name: "Veli Demir", role: "student" });
  t.students.push({ id: "stu-veli", user_id: STUDENT_USER_3.id, full_name: "Veli Demir", grade: 5, quran_level: "Elif Ba" });
  t.teacher_classes.push({ id: "cls-6b", teacher_id: MAIN_TEACHER.id, name: "6-B", level_label: "", description: "", created_at: "2026-01-02T00:00:00Z" });
  t.class_students.push({ id: "cs-3", class_id: "cls-6b", student_id: "stu-veli" });
  t.homework_assignments = [
    { id: "wa-yasin", title: "Yasin Suresi Ezberi", description: "İlk 10 ayet", week_start: "2026-11-23", week_end: "2026-11-29", due_date: "2026-11-29", created_by: TEACHER.id, created_by_name: "Ayşe Öğretmen", created_at: "2026-11-23T08:00:00Z", archived_at: null },
    { id: "wa-hadis", title: "Hadis Ezberi", description: "", week_start: "2026-11-23", week_end: "2026-11-29", due_date: "2026-11-27", created_by: TEACHER.id, created_by_name: "Ayşe Öğretmen", created_at: "2026-11-23T09:00:00Z", archived_at: null },
    { id: "wa-mat", title: "Matematik Çalışması", description: "", week_start: "2026-11-23", week_end: "2026-11-29", due_date: null, created_by: MAIN_TEACHER.id, created_by_name: "Ana Öğretmen", created_at: "2026-11-23T10:00:00Z", archived_at: null },
    { id: "wa-kitap", title: "Kitap Okuma", description: "20 sayfa", week_start: "2026-11-16", week_end: "2026-11-22", due_date: "2026-11-22", created_by: TEACHER.id, created_by_name: "Ayşe Öğretmen", created_at: "2026-11-16T08:00:00Z", archived_at: null }
  ];
  t.homework_assignment_classes = [
    { assignment_id: "wa-yasin", class_id: "cls-5a", class_name: "5-A" },
    { assignment_id: "wa-hadis", class_id: "cls-5a", class_name: "5-A" },
    { assignment_id: "wa-mat", class_id: "cls-6b", class_name: "6-B" },
    { assignment_id: "wa-kitap", class_id: "cls-5a", class_name: "5-A" }
  ];
  const hw = (id, aid, sid, cid, title, week, due) =>
    ({ id, student_id: sid, title, description: "", assigned_at: week, due_date: due, assignment_id: aid, class_id: cid });
  t.homeworks = [
    hw("wh-yasin-ali", "wa-yasin", "stu-ali", "cls-5a", "Yasin Suresi Ezberi", "2026-11-23", "2026-11-29"),
    hw("wh-yasin-ayse", "wa-yasin", "stu-ayse", "cls-5a", "Yasin Suresi Ezberi", "2026-11-23", "2026-11-29"),
    hw("wh-hadis-ali", "wa-hadis", "stu-ali", "cls-5a", "Hadis Ezberi", "2026-11-23", "2026-11-27"),
    hw("wh-hadis-ayse", "wa-hadis", "stu-ayse", "cls-5a", "Hadis Ezberi", "2026-11-23", "2026-11-27"),
    hw("wh-mat-veli", "wa-mat", "stu-veli", "cls-6b", "Matematik Çalışması", "2026-11-23", null),
    hw("wh-kitap-ali", "wa-kitap", "stu-ali", "cls-5a", "Kitap Okuma", "2026-11-16", "2026-11-22"),
    hw("wh-kitap-ayse", "wa-kitap", "stu-ayse", "cls-5a", "Kitap Okuma", "2026-11-16", "2026-11-22"),
    // Haftalık takibe bağlı olmayan eski ödev (eski sistem aynen çalışır).
    { id: "h-eski", student_id: "stu-ali", title: "Eski Ödev", description: "", assigned_at: "2026-11-10", due_date: "2026-11-15" }
  ];
  t.homework_submissions = [
    { id: "sub-yasin-ali", homework_id: "wh-yasin-ali", student_id: "stu-ali", answer_text: "Ezberledim", status: "reviewed", teacher_note: "Aferin", submitted_at: "2026-11-24T09:00:00Z" },
    { id: "sub-hadis-ali", homework_id: "wh-hadis-ali", student_id: "stu-ali", answer_text: "Okudum", status: "revision_requested", teacher_note: "Son hadisi tekrar et", submitted_at: "2026-11-24T09:30:00Z" },
    { id: "sub-hadis-ayse", homework_id: "wh-hadis-ayse", student_id: "stu-ayse", answer_text: "Düzelttim", status: "submitted", teacher_note: "İlk hadis eksik", submitted_at: "2026-11-25T08:00:00Z" },
    { id: "sub-kitap-ali", homework_id: "wh-kitap-ali", student_id: "stu-ali", answer_text: "Okudum", status: "submitted", submitted_at: "2026-11-20T09:00:00Z" },
    { id: "sub-mat-veli", homework_id: "wh-mat-veli", student_id: "stu-veli", answer_text: "Gizli cevap", status: "submitted", submitted_at: "2026-11-24T12:00:00Z" }
  ];
  t.homework_reviews = [
    { id: "rv-1", submission_id: "sub-yasin-ali", homework_id: "wh-yasin-ali", student_id: "stu-ali", teacher_name: "Ayşe Öğretmen", decision: "approved", points: 90, note: "Aferin", created_at: "2026-11-24T12:00:00Z" },
    { id: "rv-2", submission_id: "sub-hadis-ali", homework_id: "wh-hadis-ali", student_id: "stu-ali", teacher_name: "Ayşe Öğretmen", decision: "revision", points: null, note: "Son hadisi tekrar et", created_at: "2026-11-24T12:30:00Z" },
    { id: "rv-3", submission_id: "sub-hadis-ayse", homework_id: "wh-hadis-ayse", student_id: "stu-ayse", teacher_name: "Ayşe Öğretmen", decision: "revision", points: null, note: "İlk hadis eksik", created_at: "2026-11-24T13:00:00Z" }
  ];
  t.homework_review_media = [];
  for (const [k, v] of Object.entries(overrides.tables || {})) t[k] = v;
  base.users = [...base.users, STUDENT_USER_3];
  return base;
}

/** Uncaught exceptions inside the app (inline handlers, async rejections reported by jsdom). */
export function appErrors(app) {
  return app.log.errors.map(e => String(e.message) + (e.cause ? " :: " + String(e.cause.message || e.cause) : ""));
}

/** Fill the login form and submit through girisYap(), like a user would. */
export async function loginViaForm(app, { type, email, password, agb = true }) {
  app.set("agbOnayKutusu", agb);
  app.set("girisTuru", type);
  app.set("email", email);
  app.set("password", password);
  await app.call("girisYap");
  await app.flush();
}

export async function teacherApp(opts = {}) {
  const app = await loadApp({ ...opts, seed: opts.seed || baseSeed() });
  const user = opts.user || TEACHER;
  await loginViaForm(app, { type: "ogretmen", email: user.email, password: user.password });
  return app;
}

export async function studentApp(opts = {}) {
  const app = await loadApp({ ...opts, seed: opts.seed || baseSeed() });
  const user = opts.user || STUDENT_USER;
  await loginViaForm(app, { type: "ogrenci", email: user.email, password: user.password });
  return app;
}
