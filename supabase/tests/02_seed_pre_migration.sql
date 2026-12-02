-- YALNIZCA YEREL TEST: baseline şemaya (migration ÖNCESİ) örnek veri.
-- Sınıflar: 5-A, 6-B, 7-A, 8-C (boş). Öğretmenler: A, B, C, D. Öğrenciler: s1 (5-A), s2 (6-B), s3 (7-A), s4 (sınıfsız).
\set ON_ERROR_STOP on
begin;

grant usage on schema public to anon, authenticated, service_role;
grant all on all tables in schema public to anon, authenticated, service_role;
grant all on all sequences in schema public to anon, authenticated, service_role;
grant execute on all functions in schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

alter table auth.users disable trigger on_auth_user_student_sync;

insert into auth.users (id, email, raw_user_meta_data) values
  ('40b5f596-62ce-42f8-a84a-f66f2043339e', 'admin@test.local',  '{"role":"teacher"}'),
  ('a0000000-0000-0000-0000-00000000000a', 'ta@test.local',     '{"role":"teacher"}'),
  ('a0000000-0000-0000-0000-00000000000b', 'tb@test.local',     '{"role":"teacher"}'),
  ('a0000000-0000-0000-0000-00000000000c', 'tc@test.local',     '{"role":"teacher"}'),
  ('a0000000-0000-0000-0000-00000000000d', 'td@test.local',     '{"role":"teacher"}'),
  ('b0000000-0000-0000-0000-000000000001', 's1@test.local',     '{}'),
  ('b0000000-0000-0000-0000-000000000002', 's2@test.local',     '{}'),
  ('b0000000-0000-0000-0000-000000000003', 's3@test.local',     '{}'),
  ('b0000000-0000-0000-0000-000000000004', 's4@test.local',     '{}'),
  ('b0000000-0000-0000-0000-000000000009', 'new@test.local',    '{}');

insert into public.profiles (id, full_name, role) values
  ('40b5f596-62ce-42f8-a84a-f66f2043339e', 'Ana Öğretmen', 'teacher'),
  ('a0000000-0000-0000-0000-00000000000a', 'Öğretmen A', 'teacher'),
  ('a0000000-0000-0000-0000-00000000000b', 'Öğretmen B', 'teacher'),
  ('a0000000-0000-0000-0000-00000000000c', 'Öğretmen C', 'teacher'),
  ('a0000000-0000-0000-0000-00000000000d', 'Öğretmen D', 'teacher'),
  ('b0000000-0000-0000-0000-000000000001', 'Öğrenci 1', 'student'),
  ('b0000000-0000-0000-0000-000000000002', 'Öğrenci 2', 'student'),
  ('b0000000-0000-0000-0000-000000000003', 'Öğrenci 3', 'student'),
  ('b0000000-0000-0000-0000-000000000004', 'Öğrenci 4', 'student');

insert into public.teacher_classes (id, teacher_id, name) values
  ('c-5a', '40b5f596-62ce-42f8-a84a-f66f2043339e', '5-A'),
  ('c-6b', '40b5f596-62ce-42f8-a84a-f66f2043339e', '6-B'),
  ('c-7a', '40b5f596-62ce-42f8-a84a-f66f2043339e', '7-A'),
  ('c-8c', '40b5f596-62ce-42f8-a84a-f66f2043339e', '8-C');

insert into public.students (id, user_id, full_name, grade, quran_level) values
  ('5a000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'Öğrenci 1', 5, 'Elif Ba'),
  ('5a000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000002', 'Öğrenci 2', 6, 'Kur''an'),
  ('5a000000-0000-0000-0000-000000000003', 'b0000000-0000-0000-0000-000000000003', 'Öğrenci 3', 5, 'Tecvid'),
  ('5a000000-0000-0000-0000-000000000004', 'b0000000-0000-0000-0000-000000000004', 'Öğrenci 4', 6, 'Elif Ba');

insert into public.class_students (class_id, student_id) values
  ('c-5a', '5a000000-0000-0000-0000-000000000001'),
  ('c-6b', '5a000000-0000-0000-0000-000000000002'),
  ('c-7a', '5a000000-0000-0000-0000-000000000003');

-- Her öğrenci için her tabloda birer kayıt.
insert into public.daily_activity_logs (student_id, activity_key, activity_date, amount)
  select id, 'kuran', current_date, 3 from public.students;
insert into public.daily_activity_entries (student_id, activity_key, activity_date, quantity)
  select id, 'kuran', current_date, 3 from public.students;
insert into public.homeworks (id, student_id, title, file_path, description)
  select ('40000000-0000-0000-0000-00000000000' || right(id::text, 1))::uuid, id, 'Ödev ' || right(id::text, 1),
         case when right(id::text, 1) = '2' then 'odev-dosyalari/eski_6b.jpeg' end,
         case when right(id::text, 1) = '1' then '[[EKLER]][{"path":"teslimler/gomulu_5a.webm"}]' else '' end
  from public.students;
insert into public.homework_submissions (homework_id, student_id, status, file_path)
  select h.id, h.student_id, 'submitted', 'ogrenci-' || h.student_id || '/ses.m4a' from public.homeworks h;
insert into public.memorization_items (id, student_id, category, title)
  select 'm' || right(id::text, 1), id, 'sure', 'Fatiha' from public.students;
insert into public.memory_records (student_id, title) select id, 'Not' from public.students;
insert into public.student_activity_targets (student_id, activity_key, weekly_target) select id, 'kuran', 10 from public.students;
insert into public.student_target_assignments (student_id, activity_key, weekly_target, start_date, end_date)
  select id, 'kuran', 10, current_date, current_date + 7 from public.students;
insert into public.student_weekly_target_snapshots (student_id, week_start, activity_key, weekly_target)
  select id, date_trunc('week', current_date)::date, 'kuran', 10 from public.students;
insert into public.weekly_goals (student_id, title) select id, 'Hedef' from public.students;
insert into public.general_knowledge (student_id, title) select id, 'Bilgi' from public.students;

insert into public.lesson_materials (id, title, file_path) values
  ('3a000000-0000-0000-0000-000000000001', 'Eski materyal', 'ders-notlari/eski.png');
insert into public.lesson_notes (id, title) values ('3b000000-0000-0000-0000-000000000001', 'Eski not');
insert into public.lesson_sessions (id, lesson_date, title, topic_covered)
  values ('3c000000-0000-0000-0000-000000000001', current_date, 'Eski ders', 'Konu');

insert into storage.objects (bucket_id, name, owner_id) values
  ('ogrenci-dosyalari', 'odev-dosyalari/eski_6b.jpeg', '40b5f596-62ce-42f8-a84a-f66f2043339e'),
  ('ogrenci-dosyalari', 'teslimler/gomulu_5a.webm', 'b0000000-0000-0000-0000-000000000001'),
  ('ogrenci-dosyalari', 'ogrenci-5a000000-0000-0000-0000-000000000001/ses.m4a', 'b0000000-0000-0000-0000-000000000001'),
  ('ogrenci-dosyalari', 'ogrenci-5a000000-0000-0000-0000-000000000002/ses.m4a', 'b0000000-0000-0000-0000-000000000002'),
  ('ogrenci-dosyalari', 'ders-notlari/eski.png', '40b5f596-62ce-42f8-a84a-f66f2043339e'),
  ('ogrenci-dosyalari', 'kimsesiz/bilinmeyen.pdf', '40b5f596-62ce-42f8-a84a-f66f2043339e');

alter table auth.users enable trigger on_auth_user_student_sync;

-- Migration sonrası karşılaştırma için kayıt sayıları (gereksinim 10).
create table public._pre_counts as
select 'students' t, count(*) n from public.students union all
select 'profiles', count(*) from public.profiles union all
select 'class_students', count(*) from public.class_students union all
select 'teacher_classes', count(*) from public.teacher_classes union all
select 'homeworks', count(*) from public.homeworks union all
select 'homework_submissions', count(*) from public.homework_submissions union all
select 'daily_activity_logs', count(*) from public.daily_activity_logs union all
select 'lesson_materials', count(*) from public.lesson_materials union all
select 'storage_objects', count(*) from storage.objects;

commit;
