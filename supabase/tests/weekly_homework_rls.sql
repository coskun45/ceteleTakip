-- Haftalık ödev takibi (20261209) için RLS/RPC testleri.
-- 02_seed_pre_migration.sql + 20261205..20261209 uygulanmış veritabanında çalışır.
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
create function public._rows(q text) returns int language plpgsql as $$
declare n int;
begin
  execute q; get diagnostics n = row_count; return n;
exception when others then return -1;
end $$;
create function public._ok(q text) returns boolean language plpgsql as $$
begin execute q; return true; exception when others then return false; end $$;
create function public._n(q text) returns bigint language plpgsql as $$
declare n bigint;
begin execute 'select count(*) from (' || q || ') x' into n; return n; end $$;
create function public._v(q text) returns text language plpgsql as $$
declare v text;
begin execute q into v; return v; exception when others then return null; end $$;
grant execute on function public._as(uuid), public._t(boolean, text), public._rows(text), public._ok(text),
  public._n(text), public._v(text) to authenticated, anon;

\set ADMIN '''40b5f596-62ce-42f8-a84a-f66f2043339e'''
\set TA '''a0000000-0000-0000-0000-00000000000a'''
\set TB '''a0000000-0000-0000-0000-00000000000b'''
\set U1 '''b0000000-0000-0000-0000-000000000001'''
\set U2 '''b0000000-0000-0000-0000-000000000002'''
\set S1 '''5a000000-0000-0000-0000-000000000001'''
\set S4 '''5a000000-0000-0000-0000-000000000004'''
\set Q1 '''f0000000-0000-0000-0000-000000000001'''
\set Q2 '''f0000000-0000-0000-0000-000000000002'''
\set Q3 '''f0000000-0000-0000-0000-000000000003'''

-- Kurulum: öğretmen A → 5-A (öğrenci 1), öğretmen B → 6-B (öğrenci 2).
select _as(:ADMIN);
select admin_set_teacher_classes(:TA, array['c-5a']);
select admin_set_teacher_classes(:TB, array['c-6b']);
reset role;

create temp table _w as select date_trunc('week', current_date)::date as wk;
grant select on _w to authenticated;
create temp table _ids (k text primary key, id uuid);
grant all on _ids to authenticated;

-- ---------- Öğretmen A: kendi sınıfına haftalık ödev ----------
select _as(:TA);
insert into _ids select 'A1', teacher_create_weekly_homework(:Q1, 'Yasin Suresi Ezberi', 'İlk 10 ayet',
  (select wk from _w) + 2, (select wk from _w) + 6, array['c-5a']);
select _t((select id from _ids where k = 'A1') is not null, '1: öğretmen haftalık ödev oluşturur');
select _t((select week_start from public.homework_assignments where id = (select id from _ids where k = 'A1')) = (select wk from _w),
  '2: hafta Pazartesi''ye yuvarlanır (doğru hafta altında)');
select _t(_n($$select * from public.homeworks where assignment_id = (select id from _ids where k = 'A1')$$) = 1,
  '7: sınıftaki öğrenciye ödev satırı açıldı');
select _t((select id from _ids where k = 'A1') = teacher_create_weekly_homework(:Q1, 'Yasin Suresi Ezberi', 'İlk 10 ayet',
  (select wk from _w), null, array['c-5a']), 'çift tıklama: aynı istek kimliği aynı ödevi döndürür');
select _t(_n('select * from public.homework_assignments') = 1, 'çift tıklamada ikinci ödev oluşmaz');
select _t(not _ok(format($q$select teacher_create_weekly_homework(%L, '  yasin   SURESI  ezberi ', null, %L, null, array['c-5a'])$q$,
  :Q2, (select wk from _w))), 'aynı hafta + sınıf + başlık reddedilir (büyük/küçük harf ve boşluk farkı sayılmaz)');
select _t(not _ok(format($q$select teacher_create_weekly_homework(%L, 'Uzun', %L, %L, null, array['c-5a'])$q$,
  :Q2, repeat('x', 20001), (select wk from _w))), 'çok uzun açıklama anlaşılır hatayla reddedilir');
select _t((select assigned_at from public.homeworks where assignment_id = (select id from _ids where k = 'A1'))
          = (now() at time zone 'Europe/Berlin')::date, 'veriliş tarihi uygulamanın yerel günü (Europe/Berlin)');
select _t(not _ok(format($q$select teacher_create_weekly_homework(%L, 'Başka', null, %L, null, array['c-6b'])$q$,
  :Q2, (select wk from _w))), '8: öğretmen A, 6-B sınıfına ödev veremez');
select _t(not _ok(format($q$select teacher_create_weekly_homework(%L, 'Çoklu', null, %L, null, array['c-5a','c-6b'])$q$,
  :Q2, (select wk from _w))), '8: yetkisiz sınıf içeren çoklu seçim reddedilir');
select _t(not _ok(format($q$select teacher_create_weekly_homework(%L, 'Dosyalı', null, %L, null, array['c-5a'], 'c/c-6b/odevler_ogretmen/x.pdf', 'x.pdf')$q$,
  :Q2, (select wk from _w))), 'başka sınıfın klasöründeki dosya bağlanamaz');
select _t(not _ok(format($q$select teacher_create_weekly_homework(%L, '', null, %L, null, array['c-5a'])$q$,
  :Q2, (select wk from _w))), 'boş başlık reddedilir');
select _t(_rows($$insert into public.homework_assignments (title, week_start) values ('x', date_trunc('week', current_date)::date)$$) = -1,
  'tabloya doğrudan yazılamaz (yalnızca RPC)');
select _t(_rows('update public.homework_assignments set title = $$x$$') <= 0, 'öğretmen ödevi doğrudan güncelleyemez');
select _t(_rows('delete from public.homework_assignments') <= 0, 'öğretmen ödevi doğrudan silemez');
select _t(_rows($$delete from public.homeworks where assignment_id is not null$$) = -1,
  '15: haftalık takipteki ödev satırı öğretmence silinemez');
select _t(_rows($$update public.homeworks set assignment_id = null where assignment_id is not null$$) = -1,
  'haftalık ödev bağlantısı koparılamaz');
reset role;
select _t(_n('select * from public.homeworks where assignment_id is not null') = 1, '15: kayıt yerinde');

-- ---------- Öğretmen B: kendi sınıfı; A'nın ödevini görmez ----------
select _as(:TB);
select _t(_n('select * from public.homework_assignments') = 0 and _n('select * from public.homework_assignment_classes') = 0,
  '14: öğretmen B, 5-A''nın haftalık ödev listesini göremez');
insert into _ids select 'B1', teacher_create_weekly_homework(:Q3, 'Kitap Okuma', null, (select wk from _w), null, array['c-6b']);
select _t(_n('select * from public.homework_assignments') = 1, 'öğretmen B yalnızca kendi sınıfının ödevini görür');
select _t(not _ok(format('select teacher_set_weekly_homework_archived(%L, true)', (select id from _ids where k = 'A1'))),
  'öğretmen B, A''nın ödevini arşivleyemez');
select _t(not _ok(format('select teacher_assign_weekly_homework_missing(%L)', (select id from _ids where k = 'A1'))),
  'öğretmen B, A''nın ödevine öğrenci ekleyemez');
select _t(_rows(format($q$insert into public.homeworks (student_id, title, assignment_id, class_id)
  values ('5a000000-0000-0000-0000-000000000002', 'x', %L, 'c-6b')$q$, (select id from _ids where k = 'A1'))) = -1,
  'başka sınıfın ödevine sahte bağlantı eklenemez');
reset role;

-- ---------- Öğrenciler: yalnızca kendi ödevleri ----------
select _as(:U1);
select _t(_n('select * from public.homework_assignments') = 1
      and _v('select title from public.homework_assignments') = 'Yasin Suresi Ezberi',
  '12: öğrenci 1 yalnızca kendisine verilen haftalık ödevi görür');
select _t(_n('select * from public.homework_assignment_classes') = 1, 'öğrenci kendi ödevinin sınıf satırını görür');
select _t(_n('select * from public.homeworks where assignment_id is not null') = 1, 'öğrenci kendi ödev satırını görür');
select _t(not _ok(format($q$select teacher_create_weekly_homework(%L, 'x', null, %L, null, array['c-5a'])$q$, :Q2, (select wk from _w))),
  'öğrenci haftalık ödev oluşturamaz');
select _t(_rows(format($q$insert into public.homework_submissions (homework_id, student_id, status, answer_text)
  select id, student_id, 'submitted', 'yaptım' from public.homeworks where assignment_id = %L$q$, (select id from _ids where k = 'A1'))) = 1,
  '9: öğrenci haftalık ödevi gönderir (mevcut teslim sistemi)');
reset role;

select _as(:U2);
select _t(_n('select * from public.homework_assignments') = 1
      and _v('select title from public.homework_assignments') = 'Kitap Okuma',
  '13: öğrenci 2 başka öğrencinin ödevini görmez');
select _t(_n($$select * from public.homeworks where student_id = '5a000000-0000-0000-0000-000000000001'$$) = 0
      and _n($$select * from public.homework_submissions where student_id = '5a000000-0000-0000-0000-000000000001'$$) = 0,
  '13: öğrenci 2, öğrenci 1''in ödev ve durumlarını göremez');
reset role;

-- ---------- Sonradan katılan öğrenci: "Eksiklere de ver" ----------
insert into public.class_students (class_id, student_id) values ('c-5a', :S4);
select _as(:TA);
select _t(teacher_assign_weekly_homework_missing((select id from _ids where k = 'A1')) = 1, 'sonradan katılan öğrenciye ödev verilir');
select _t(teacher_assign_weekly_homework_missing((select id from _ids where k = 'A1')) = 0, 'ikinci kez çağırınca tekrar atanmaz');
select _t(_n($$select * from public.homeworks where assignment_id is not null$$) = 2, 'öğretmen A iki öğrencinin satırını görür');

-- ---------- Arşiv ----------
select _t(_ok(format('select teacher_set_weekly_homework_archived(%L, true)', (select id from _ids where k = 'A1'))), 'öğretmen kendi ödevini arşivler');
select _t(_v(format('select (archived_at is not null)::text from public.homework_assignments where id = %L', (select id from _ids where k = 'A1'))) = 'true',
  'arşivlendi (silinmedi)');
select _t(not _ok(format('select teacher_assign_weekly_homework_missing(%L)', (select id from _ids where k = 'A1'))), 'arşivli ödeve öğrenci eklenmez');
select _t(_ok(format('select teacher_set_weekly_homework_archived(%L, false)', (select id from _ids where k = 'A1'))), 'arşivden geri alınır');
reset role;
select _t(_n('select * from public.homeworks where assignment_id is not null') = 3, '15: arşiv hiçbir ödev satırını silmez');

-- ---------- Yönetici ----------
select _as(:ADMIN);
select _t(_n('select * from public.homework_assignments') = 2 and _n('select * from public.homework_assignment_classes') = 2,
  'yönetici bütün sınıfların haftalık ödevlerini görür');
-- Öğrenci 1 sınıf değiştirir: geçmiş haftanın kaydı kalır.
select teacher_move_student_class(:S1, 'c-7a', 'c-5a');
reset role;
select _t(_n($$select * from public.homeworks where student_id = '5a000000-0000-0000-0000-000000000001' and assignment_id is not null$$) = 1
      and _n($$select * from public.homework_submissions s join public.homeworks h on h.id = s.homework_id
               where h.student_id = '5a000000-0000-0000-0000-000000000001' and h.assignment_id is not null$$) = 1,
  'sınıf değiştiren öğrencinin geçmiş ödev ve teslimi korunur');
select _as(:U1);
select _t(_n('select * from public.homework_assignments') = 1, 'sınıf değiştiren öğrenci geçmiş haftalık ödevini görmeye devam eder');
reset role;

-- ---------- Yönetici sıfırlaması haftalık ödevleri de siler ----------
select _as(:TA);
select _t(not _ok('select reset_student_tracking(false, false, false, true)'), 'öğretmen sıfırlama yapamaz');
reset role;
select _as(:ADMIN);
select reset_student_tracking(false, false, false, true);
reset role;
select _t(_n('select * from public.homework_assignments') = 0 and _n('select * from public.homework_assignment_classes') = 0
      and _n('select * from public.homeworks') = 0, 'sıfırlama haftalık ödevleri yarım bırakmaz');

rollback;
\echo 'weekly_homework_rls: tüm kontroller geçti'
