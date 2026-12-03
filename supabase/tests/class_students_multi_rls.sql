-- Çoklu sınıf üyeliği (20261208) için RLS/RPC testleri.
-- 02_seed_pre_migration.sql + 20261205 … 20261208 uygulanmış veritabanında çalışır.
-- Tek transaction, sonunda ROLLBACK. Başarısız olan ilk kontrol hata verir.
\set ON_ERROR_STOP on
\pset tuples_only on
\pset format unaligned
begin;

create function public._as(p uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', p::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function public._t(ok boolean, msg text) returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'TEST BAŞARISIZ: %', msg; end if;
  raise notice 'ok  %', msg;
end $$;
create function public._ok(q text) returns boolean language plpgsql as $$
begin execute q; return true; exception when others then return false; end $$;
create function public._n(q text) returns bigint language plpgsql as $$
declare n bigint;
begin execute 'select count(*) from (' || q || ') x' into n; return n; end $$;
grant execute on function public._as(uuid), public._t(boolean, text), public._ok(text), public._n(text)
  to authenticated, anon;

\set ADMIN '''40b5f596-62ce-42f8-a84a-f66f2043339e'''
\set TA '''a0000000-0000-0000-0000-00000000000a'''
\set TB '''a0000000-0000-0000-0000-00000000000b'''
\set S1 '''5a000000-0000-0000-0000-000000000001'''
\set S2 '''5a000000-0000-0000-0000-000000000002'''
\set S3 '''5a000000-0000-0000-0000-000000000003'''

-- ---------- Şema ----------
select _t(not exists (select 1 from pg_constraint where conname = 'uq_class_students_student'),
  'şema: öğrenci başına tek sınıf kısıtı kaldırıldı');
select _t(exists (select 1 from pg_constraint where conname = 'class_students_class_student_uniq'),
  'şema: (sınıf, öğrenci) benzersizliği duruyor');
select _t((select count(*) from public.class_students_backup_20261208) = (select count(*) from public.class_students),
  'yedek: class_students yedeği alındı');
select _t((select count(*) from public.class_students) = 3, 'migration hiçbir üyeliği silmedi');

-- Kurulum: öğretmen A → 5-A + 7-A, öğretmen B → 6-B.
select _as(:ADMIN);
select admin_set_teacher_classes(:TA, array['c-5a', 'c-7a']);
select admin_set_teacher_classes(:TB, array['c-6b']);
reset role;

-- ---------- Yönetici: öğrenci ikinci sınıfa eklenir, ilk sınıfında kalır ----------
select _as(:ADMIN);
select teacher_add_student_to_class(:S1, 'c-8c');
reset role;
select _t((select array_agg(class_id order by class_id) from public.class_students where student_id = :S1) = array['c-5a', 'c-8c'],
  'çoklu: yönetici öğrenciyi ikinci sınıfa ekler, ilk sınıf korunur');
select _as(:ADMIN);
select teacher_add_student_to_class(:S1, 'c-8c'); -- tekrar: hata yok, kopya yok
reset role;
select _t((select count(*) from public.class_students where student_id = :S1 and class_id = 'c-8c') = 1,
  'çoklu: aynı sınıfa ikinci ekleme kopya oluşturmaz');
select _t(not _ok($$insert into public.class_students (class_id, student_id) values ('c-8c', '5a000000-0000-0000-0000-000000000001')$$),
  'çoklu: aynı (sınıf, öğrenci) çifti doğrudan da eklenemez');

-- ---------- Öğretmen A: kendi öğrencisini kendi diğer sınıfına ekler ----------
select _as(:TA);
select _t(_ok($$select teacher_add_student_to_class('5a000000-0000-0000-0000-000000000003', 'c-5a')$$),
  'öğretmen: kendi öğrencisini kendi diğer sınıfına ekleyebilir');
select _t(not _ok($$select teacher_add_student_to_class('5a000000-0000-0000-0000-000000000002', 'c-5a')$$),
  'öğretmen: başka sınıfın öğrencisini kendi sınıfına çekemez');
select _t(not _ok($$select teacher_add_student_to_class('5a000000-0000-0000-0000-000000000003', 'c-6b')$$),
  'öğretmen: yetkisiz sınıfa öğrenci ekleyemez');
reset role;
select _t((select array_agg(class_id order by class_id) from public.class_students where student_id = :S3) = array['c-5a', 'c-7a'],
  'öğretmen: öğrenci 3 hem 5-A hem 7-A''da');
select _t((select array_agg(class_id) from public.class_students where student_id = :S2) = array['c-6b'],
  'öğretmen: 6-B öğrencisi etkilenmedi');

-- Öğretmen B, 5-A'daki öğrenciyi göremez ama 6-B'deki kendi öğrencisini görmeye devam eder.
select _as(:TB);
select _t(_n('select * from public.students') = 1, 'görünürlük: öğretmen B yalnızca kendi öğrencisini görür');
reset role;

-- ---------- Taşıma yalnızca kaynak sınıftan çıkarır ----------
select _as(:ADMIN);
select teacher_move_student_class(:S1, 'c-6b', 'c-8c');
reset role;
select _t((select array_agg(class_id order by class_id) from public.class_students where student_id = :S1) = array['c-5a', 'c-6b'],
  'taşıma: yalnızca kaynak sınıf (8-C) değişti, 5-A korundu');
select _as(:TA);
select _t(not _ok($$select teacher_move_student_class('5a000000-0000-0000-0000-000000000001', 'c-7a', 'c-6b')$$),
  'taşıma: öğretmen yetkisiz kaynak sınıftan (6-B) çıkaramaz');
reset role;
select _t((select count(*) from public.class_students where student_id = :S1 and class_id = 'c-6b') = 1,
  'taşıma: reddedilen taşıma hiçbir şeyi değiştirmedi');
-- Eski istemci (kaynak sınıf vermeden) çağırınca öğrenci yalnızca hedef sınıfta kalır.
select _as(:ADMIN);
select teacher_move_student_class(:S3, 'c-7a');
reset role;
select _t((select array_agg(class_id) from public.class_students where student_id = :S3) = array['c-7a'],
  'taşıma: kaynak verilmezse (eski istemci) diğer sınıflardan çıkarır');

-- Eski 2 argümanlı çağrı, öğretmenin yetkisi olmayan sınıftaki üyeliği silemez.
select _as(:ADMIN);
select teacher_add_student_to_class(:S3, 'c-6b'); -- öğrenci 3: 7-A (öğretmen A) + 6-B (öğretmen B)
reset role;
select _as(:TA);
select teacher_move_student_class(:S3, 'c-5a');
reset role;
select _t((select array_agg(class_id order by class_id) from public.class_students where student_id = :S3) = array['c-5a', 'c-6b'],
  'taşıma (eski istemci): öğretmen A, öğretmen B''nin sınıfındaki (6-B) üyeliği silemez');

-- ---------- Çıkarma diğer öğrencileri etkilemez ----------
select _as(:ADMIN);
delete from public.class_students where student_id = :S1 and class_id = 'c-5a';
reset role;
select _t((select count(*) from public.class_students where student_id = :S2) = 1
  and (select count(*) from public.class_students where student_id = :S1) = 1,
  'çıkarma: yalnızca seçilen üyelik silindi');

-- ---------- Denetim kaydı ----------
select _t((select count(*) from public.class_students_audit where op = 'INSERT' and student_id = :S1 and class_id = 'c-8c') = 1,
  'denetim: ekleme kaydedildi');
select _t((select count(*) from public.class_students_audit where op = 'DELETE' and student_id = :S1 and class_id = 'c-5a'
  and actor = :ADMIN) = 1, 'denetim: silme ve silen kişi kaydedildi');
select _as(:TA);
select _t(_n('select * from public.class_students_audit') = 0, 'denetim: öğretmen denetim kaydını okuyamaz');
select _t(not _ok($$insert into public.class_students_audit (op) values ('X')$$), 'denetim: istemci denetim kaydı yazamaz');
reset role;
select _as(:ADMIN);
select _t(_n('select * from public.class_students_audit') > 0, 'denetim: yönetici okuyabilir');
select _t(not _ok($$delete from public.class_students_audit$$), 'denetim: yönetici bile silemez');
reset role;

-- ---------- Hesap silinince sınıflar ve üyelikler silinmez ----------
insert into auth.users (id, email) values ('f0000000-0000-0000-0000-00000000000f', 'gecici@test.local');
insert into public.teacher_classes (id, teacher_id, name) values ('c-gecici', 'f0000000-0000-0000-0000-00000000000f', 'Geçici');
insert into public.class_students (class_id, student_id) values ('c-gecici', :S2);
delete from auth.users where id = 'f0000000-0000-0000-0000-00000000000f';
select _t((select teacher_id from public.teacher_classes where id = 'c-gecici') is null,
  'koruma: hesabı silinen kişinin sınıfı silinmedi (teacher_id = null)');
select _t((select count(*) from public.class_students where class_id = 'c-gecici') = 1,
  'koruma: o sınıfın üyelikleri silinmedi');

rollback;
