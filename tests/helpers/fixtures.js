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
