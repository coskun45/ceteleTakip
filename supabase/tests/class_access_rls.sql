-- Sınıf bazlı yetkilendirme: kabul kriterleri (madde 8) için RLS testleri.
-- 02_seed_pre_migration.sql + 20261205_class_based_access.sql uygulanmış bir veritabanında çalışır.
-- Her şey tek transaction içinde ve sonunda ROLLBACK edilir. Başarısız olan ilk kontrol hata verir.
\set ON_ERROR_STOP on
\pset tuples_only on
\pset format unaligned
begin;

-- ---------- yardımcılar ----------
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

-- Etkilenen satır sayısı; hata (RLS ihlali / yetki) olursa -1.
create function public._rows(q text) returns int language plpgsql as $$
declare n int;
begin
  execute q; get diagnostics n = row_count; return n;
exception when others then return -1;
end $$;

create function public._n(q text) returns bigint language plpgsql as $$
declare n bigint;
begin execute 'select count(*) from (' || q || ') x' into n; return n; end $$;

grant execute on function public._as(uuid), public._t(boolean, text), public._rows(text), public._n(text)
  to authenticated, anon;

-- Kimlikler
\set ADMIN '''40b5f596-62ce-42f8-a84a-f66f2043339e'''
\set TA '''a0000000-0000-0000-0000-00000000000a'''
\set TB '''a0000000-0000-0000-0000-00000000000b'''
\set TC '''a0000000-0000-0000-0000-00000000000c'''
\set TD '''a0000000-0000-0000-0000-00000000000d'''
\set U1 '''b0000000-0000-0000-0000-000000000001'''
\set U2 '''b0000000-0000-0000-0000-000000000002'''
\set S1 '''5a000000-0000-0000-0000-000000000001'''
\set S2 '''5a000000-0000-0000-0000-000000000002'''
\set S3 '''5a000000-0000-0000-0000-000000000003'''

-- ---------- 10) Mevcut kayıtlar korunuyor mu? ----------
select _t(not exists (
  select 1 from public._pre_counts p
  where p.n <> case p.t
    when 'students' then (select count(*) from public.students)
    when 'profiles' then (select count(*) from public.profiles)
    when 'class_students' then (select count(*) from public.class_students)
    when 'teacher_classes' then (select count(*) from public.teacher_classes)
    when 'homeworks' then (select count(*) from public.homeworks)
    when 'homework_submissions' then (select count(*) from public.homework_submissions)
    when 'daily_activity_logs' then (select count(*) from public.daily_activity_logs)
    when 'lesson_materials' then (select count(*) from public.lesson_materials)
    when 'storage_objects' then (select count(*) from storage.objects) end),
  '10: migration hiçbir kaydı silmedi');
select _t((select role from public.profiles where id = :ADMIN) = 'admin', '10: ana öğretmen yönetici oldu');
select _t((select count(*) from public.profiles where role = 'teacher') = 4, '10: diğer öğretmenler öğretmen olarak kaldı');
select _t((select count(*) from public.teacher_class_access) = 0, 'geçiş: hiçbir öğretmene otomatik sınıf yetkisi verilmedi');
select _t((select public from storage.buckets where id = 'ogrenci-dosyalari') = false, 'storage: bucket artık private');

-- ---------- geçiş anı: atama yapılmadan önce öğretmen hiçbir şey görmez ----------
select _as(:TA);
select _t(_n('select * from public.students') = 0, 'geçiş: sınıfı atanmamış öğretmen öğrenci göremez');
reset role;

-- ---------- yönetici sınıf atar ----------
select _as(:ADMIN);
select admin_set_teacher_classes(:TA, array['c-5a']);
select admin_set_teacher_classes(:TB, array['c-6b']);
select admin_set_teacher_classes(:TC, array['c-5a', 'c-7a']);
select _t(_n('select * from admin_list_teachers()') = 5, '5: yönetici öğretmen listesini görür');
-- 9) Yönetici her şeyi görür
select _t(_n('select * from public.students') = 4, '9: yönetici tüm öğrencileri görür');
select _t(_n('select * from public.teacher_classes') = 4, '9: yönetici tüm sınıfları görür');
select _t(_n('select * from public.homeworks') = 4, '9: yönetici tüm ödevleri görür');
select _t(_n('select * from public.lesson_materials') = 1, '9: yönetici sınıfsız eski materyali görür');
select _t(_n('select * from storage.objects') = 6, '9: yönetici tüm dosyaları görür');
reset role;

-- ---------- 1–6) Öğretmen A (yalnızca 5-A) ----------
select _as(:TA);
select _t(_n('select * from public.students') = 1, '1: 5-A öğretmeni tek öğrenci görür');
select _t((select id from public.students) = :S1, '1: görünen öğrenci 5-A öğrencisi');
select _t(_n('select * from public.teacher_classes') = 1 and (select name from public.teacher_classes) = '5-A',
  '2: yalnızca 5-A sınıfı görünür (6-B adı görünmez)');
select _t(_n($$select * from public.teacher_classes where name ilike '%6%'$$) = 0, '2: arama ile 6-B bulunamaz');
select _t(_n($$select * from public.students where full_name ilike '%Öğrenci 2%'$$) = 0, '2: arama ile 6-B öğrencisi bulunamaz');
select _t(_n('select * from public.class_students') = 1, '2: yalnızca 5-A üyelikleri görünür');
select _t(_n('select * from public.students where id = ' || quote_literal(:S2)) = 0, '3: 6-B öğrencisine kimlikle doğrudan erişim engelli');
select _t(_n('select * from public.profiles where id = ' || quote_literal(:U2)) = 0, '3: 6-B öğrencisinin profili görünmez');
select _t(_rows('update public.students set full_name = ''x'' where id = ' || quote_literal(:S2)) = 0, '3: 6-B öğrencisi düzenlenemez');
select _t(_rows('delete from public.students where id = ' || quote_literal(:S2)) = 0, '3: 6-B öğrencisi silinemez');

-- 4) Raporlar, çetele, haftalık gelişim geçmişi, hedefler
select _t(_n('select * from public.daily_activity_logs') = 1
      and (select student_id from public.daily_activity_logs) = :S1, '4: çetele yalnızca 5-A');
select _t(_n('select * from public.daily_activity_entries') = 1, '4: günlük girişler yalnızca 5-A');
select _t(_n('select * from public.student_weekly_target_snapshots') = 1, '4: haftalık geçmiş anlık kaydı yalnızca 5-A');
select _t(_n('select * from public.student_activity_targets') = 1, '4: hedefler yalnızca 5-A');
select _t(_n('select * from public.student_target_assignments') = 1, '4: hedef atamaları yalnızca 5-A');
select _t(_n('select * from public.weekly_goals') = 1, '4: haftalık hedefler yalnızca 5-A');
select _t(_n('select * from public.memorization_items') = 1, '4: ezber yalnızca 5-A');
select _t(_rows('update public.daily_activity_logs set amount = 99 where student_id = ' || quote_literal(:S2)) = 0, '4: 6-B çetelesi değiştirilemez');
select _t(_rows('insert into public.student_activity_targets (student_id, activity_key, weekly_target) values ('
              || quote_literal(:S2) || ', ''yeni'', 5)') = -1, '4: 6-B öğrencisine hedef eklenemez');

-- 5) Ödevler, notlar, materyaller, dosyalar
select _t(_n('select * from public.homeworks') = 1, '5: ödevler yalnızca 5-A');
select _t(_n('select * from public.homework_submissions') = 1, '5: teslimler yalnızca 5-A');
select _t(_n('select * from public.memory_records') = 1, '5: öğretmen notları yalnızca 5-A');
select _t(_n('select * from public.general_knowledge') = 1, '5: genel bilgi yalnızca 5-A');
select _t(_rows('insert into public.homeworks (student_id, title) values (' || quote_literal(:S2) || ', ''x'')') = -1, '5: 6-B öğrencisine ödev verilemez');
select _t(_rows('delete from public.homeworks where student_id = ' || quote_literal(:S2)) = 0, '5: 6-B ödevi silinemez');
select _t(_n('select * from public.lesson_materials') = 0, '5: sınıfsız eski materyal öğretmene görünmez');
select _t(_n('select * from public.lesson_notes') = 0 and _n('select * from public.lesson_sessions') = 0, '5: sınıfsız eski not/oturum görünmez');
select _t(_rows($$insert into public.lesson_materials (title, class_id) values ('5A materyal', 'c-5a')$$) = 1, '5: kendi sınıfına materyal ekler');
select _t(_rows($$insert into public.lesson_materials (title, class_id) values ('6B materyal', 'c-6b')$$) = -1, '5: başka sınıfa materyal ekleyemez');
select _t(_rows($$insert into public.lesson_materials (title) values ('sınıfsız')$$) = -1, '5: sınıfsız materyal ekleyemez');
select _t(_rows($$insert into public.lesson_sessions (lesson_date, title, topic_covered, class_id) values (current_date, 'd', 't', 'c-6b')$$) = -1, '5: başka sınıfa ders oturumu ekleyemez');
select _t(_n($$select * from storage.objects where name = 'teslimler/gomulu_5a.webm'$$) = 1, '5: 5-A ödevine gömülü eski dosya okunur');
select _t(_n($$select * from storage.objects where name = 'ogrenci-5a000000-0000-0000-0000-000000000001/ses.m4a'$$) = 1, '5: 5-A öğrencisinin eski teslim dosyası okunur');
select _t(_n($$select * from storage.objects where name = 'odev-dosyalari/eski_6b.jpeg'$$) = 0, '5: 6-B ödev dosyası okunamaz');
select _t(_n($$select * from storage.objects where name like 'ogrenci-5a000000-0000-0000-0000-000000000002/%'$$) = 0, '5: 6-B teslim dosyası okunamaz');
select _t(_n($$select * from storage.objects where name in ('kimsesiz/bilinmeyen.pdf', 'ders-notlari/eski.png')$$) = 0, '5: eşlenmemiş / sınıfsız dosyalar okunamaz');
select _t(_rows($$insert into storage.objects (bucket_id, name) values ('ogrenci-dosyalari', 's/5a000000-0000-0000-0000-000000000001/yeni.pdf')$$) = 1, '5: kendi öğrencisinin klasörüne yükler');
select _t(_rows($$insert into storage.objects (bucket_id, name) values ('ogrenci-dosyalari', 's/5a000000-0000-0000-0000-000000000002/yeni.pdf')$$) = -1, '5: başka sınıf öğrencisinin klasörüne yükleyemez');
select _t(_rows($$insert into storage.objects (bucket_id, name) values ('ogrenci-dosyalari', 'c/c-5a/materyal.pdf')$$) = 1, '5: kendi sınıf klasörüne yükler');
select _t(_rows($$insert into storage.objects (bucket_id, name) values ('ogrenci-dosyalari', 'c/c-6b/materyal.pdf')$$) = -1, '5: başka sınıf klasörüne yükleyemez');
select _t(_rows($$insert into storage.objects (bucket_id, name) values ('ogrenci-dosyalari', 'serbest/dosya.pdf')$$) = -1, '5: kural dışı klasöre yükleyemez');
select _t(_rows($$delete from storage.objects where name = 'odev-dosyalari/eski_6b.jpeg'$$) = 0, '5: 6-B dosyası silinemez');

-- 6) Doğrudan sorgu / yetki yükseltme denemeleri
select _t(_rows($$insert into public.teacher_classes (id, teacher_id, name) values ('c-x', 'a0000000-0000-0000-0000-00000000000a', 'X')$$) = -1, '6: öğretmen sınıf açamaz');
select _t(_rows($$delete from public.teacher_classes where id = 'c-5a'$$) = 0, '6: öğretmen sınıf silemez');
select _t(_rows($$insert into public.teacher_class_access (teacher_id, class_id) values ('a0000000-0000-0000-0000-00000000000a', 'c-6b')$$) = -1, '6: öğretmen kendine sınıf yetkisi veremez');
select _t(_rows($$update public.profiles set role = 'admin' where id = auth.uid()$$) = 0, '6: öğretmen kendini yönetici yapamaz');
select _t(_rows($$insert into public.class_students (class_id, student_id) values ('c-6b', '5a000000-0000-0000-0000-000000000001')$$) = -1, '6: öğrenciyi başka sınıfa taşıyamaz');
select _t(_rows($$delete from public.class_students where class_id = 'c-6b'$$) = 0, '6: başka sınıfın üyeliklerini silemez');
select _t(_rows($$insert into public.class_students (class_id, student_id) values ('c-5a', '5a000000-0000-0000-0000-000000000004')$$) = -1, '6: sınıfsız/başka öğrenciyi kendi sınıfına çekemez');
select _t(_rows('select teacher_reset_student_password(' || quote_literal(:S2) || ', ''123456'')') = -1, '6: 6-B öğrencisinin şifresi sıfırlanamaz');
select _t(_rows('select teacher_delete_student(' || quote_literal(:S1) || ')') = -1, '6: öğretmen öğrenci hesabını tamamen silemez (yalnızca yönetici)');
select _t(_rows('select reset_student_tracking(true, true, true, true)') = -1, '6: öğretmen toplu sıfırlama yapamaz');
select _t(_rows($$select admin_set_teacher_classes('a0000000-0000-0000-0000-00000000000a', array['c-6b'])$$) = -1, '6: öğretmen yetki atayamaz');
select _t(_rows($$select admin_set_teacher_active('a0000000-0000-0000-0000-00000000000b', false)$$) = -1, '6: öğretmen başka öğretmeni kapatamaz');
select _t(_n('select * from admin_list_teachers()') = 0, '6: öğretmen öğretmen listesini göremez');
select _t(_rows($$update public.activity_settings set points_per_unit = 99$$) = 0, '6: öğretmen genel puan ayarlarını değiştiremez');
-- Öğrenci ekleme: yalnızca yetkili sınıfa
select _t(_rows($$select teacher_register_student('b0000000-0000-0000-0000-000000000009', 'Yeni', 5, 'Elif Ba', array['c-6b'])$$) = -1, '4.bölüm: yetkisiz sınıfa öğrenci eklenemez');
select _t(_rows($$select teacher_register_student('b0000000-0000-0000-0000-000000000009', 'Yeni', 5, 'Elif Ba', array[]::text[])$$) = -1, '4.bölüm: öğretmen sınıfsız öğrenci ekleyemez');
select _t(_rows($$select teacher_register_student('b0000000-0000-0000-0000-000000000002', 'Ele geçir', 5, 'Elif Ba', array['c-5a'])$$) = -1, '4.bölüm: başka sınıfın öğrenci hesabı ele geçirilemez');
select _t(_rows($$select teacher_register_student('b0000000-0000-0000-0000-000000000009', 'Yeni', 5, 'Elif Ba', array['c-5a'])$$) = 1, '4.bölüm: yetkili sınıfa öğrenci eklenir');
select _t(_n('select * from public.students') = 2, '4.bölüm: yeni öğrenci hemen listede');
reset role;

-- ---------- Öğretmen B (yalnızca 6-B) ----------
select _as(:TB);
select _t(_n('select * from public.students') = 1 and (select id from public.students) = :S2, '2: 6-B öğretmeni yalnızca 6-B öğrencisini görür');
select _t(_n($$select * from storage.objects where name = 'odev-dosyalari/eski_6b.jpeg'$$) = 1, '5: 6-B öğretmeni 6-B ödev dosyasını okur');
reset role;

-- ---------- 7) Öğretmen C (5-A ve 7-A) ----------
select _as(:TC);
select _t(_n('select * from public.teacher_classes') = 2, '7: iki sınıflı öğretmen tam iki sınıf görür');
select _t(_n('select * from public.students') = 3, '7: iki sınıflı öğretmen iki sınıfın öğrencilerini görür (5-A:2, 7-A:1)');
select _t(_n('select * from public.students where id = ' || quote_literal(:S2)) = 0, '7: 6-B öğrencisi görünmez');
-- Ödev dosyası bir sınıf klasörüne yüklenip başka sınıftaki öğrenciye de gönderilebilir.
select _t(_rows($$insert into storage.objects (bucket_id, name, owner_id) values ('ogrenci-dosyalari', 'c/c-7a/odevler_ogretmen/ortak.pdf', 'a0000000-0000-0000-0000-00000000000c')$$) = 1, '7: öğretmen kendi sınıf klasörüne ödev dosyası yükler');
select _t(_rows($$insert into public.homeworks (student_id, title, file_path) values ('5a000000-0000-0000-0000-000000000001', 'Ortak ödev', 'c/c-7a/odevler_ogretmen/ortak.pdf')$$) = 1, '7: aynı dosyayla 5-A öğrencisine ödev verir');
reset role;

-- ---------- Sınıfı olmayan öğretmen D ----------
select _as(:TD);
select _t(_n('select * from public.students') = 0 and _n('select * from public.teacher_classes') = 0
      and _n('select * from public.homeworks') = 0 and _n('select * from storage.objects') = 0,
  'sınıfı atanmamış öğretmen hiçbir öğrenci verisine erişemez');
reset role;

-- ---------- Öğrenci ----------
select _as(:U1);
select _t(_n('select * from public.students') = 1 and (select id from public.students) = :S1, 'öğrenci yalnızca kendini görür');
select _t(_n('select * from public.homeworks') = 2 and _n('select * from public.homeworks where student_id <> ' || quote_literal(:S1)) = 0, 'öğrenci yalnızca kendi ödevlerini görür');
select _t(_n('select * from public.teacher_classes') = 1, 'öğrenci yalnızca kendi sınıfını görür');
select _t(_n('select * from public.lesson_materials') = 1, 'öğrenci kendi sınıfının materyalini görür');
select _t(_rows($$update public.profiles set role = 'teacher' where id = auth.uid()$$) = 0, 'öğrenci rolünü değiştiremez (eski açık kapandı)');
select _t(_rows($$insert into public.daily_activity_logs (student_id, activity_key, activity_date, amount) values ('5a000000-0000-0000-0000-000000000001', 'namaz', current_date, 1)$$) = 1, 'öğrenci kendi çetelesini yazar');
select _t(_rows($$insert into public.daily_activity_logs (student_id, activity_key, activity_date, amount) values ('5a000000-0000-0000-0000-000000000002', 'namaz', current_date, 1)$$) = -1, 'öğrenci başkasının çetelesine yazamaz');
select _t(_rows($$insert into public.student_weekly_target_snapshots (student_id, week_start, activity_key, weekly_target) values ('5a000000-0000-0000-0000-000000000001', current_date - 60, 'x', 1)$$) = -1, 'öğrenci geçmiş hafta hedefini değiştiremez');
select _t(_n($$select * from storage.objects where name like 'ogrenci-5a000000-0000-0000-0000-000000000002/%'$$) = 0, 'öğrenci başkasının dosyasını okuyamaz');
select _t(_n($$select * from storage.objects where name = 'c/c-7a/odevler_ogretmen/ortak.pdf'$$) = 1, 'öğrenci kendisine verilen ödevin dosyasını (başka sınıf klasöründe olsa da) okur');
select _t(_n($$select * from storage.objects where name like 'c/c-5a/%'$$) = 1, 'öğrenci kendi sınıf klasöründeki materyali okur');
select _t(_rows($$insert into storage.objects (bucket_id, name) values ('ogrenci-dosyalari', 's/5a000000-0000-0000-0000-000000000001/odev.webm')$$) = 1, 'öğrenci kendi klasörüne yükler');
select _t(_rows($$insert into storage.objects (bucket_id, name) values ('ogrenci-dosyalari', 's/5a000000-0000-0000-0000-000000000002/odev.webm')$$) = -1, 'öğrenci başkasının klasörüne yükleyemez');
reset role;

-- Bildirimler yalnızca ilgili öğretmenlere gider (öğrenci 1'in çetele kaydı yukarıda eklendi).
select _t((select count(*) from public.app_notifications
           where event_type = 'tracker_added' and actor_id = :U1 and recipient_id in (:TB, :TD)) = 0, 'bildirim: başka sınıf öğretmenlerine gitmez');
select _t((select count(*) from public.app_notifications
           where event_type = 'tracker_added' and actor_id = :U1 and recipient_id in (:TA, :TC, :ADMIN)) = 3, 'bildirim: 5-A öğretmenleri ve yöneticiye gider');

-- ---------- anon ----------
set local role anon;
select _t(_n('select * from public.students') = 0 and _n('select * from storage.objects') = 0, 'anon hiçbir veri göremez');
reset role;

-- ---------- 8) Yetki kaldırma anında etkili ----------
select _as(:ADMIN);
select admin_set_teacher_classes(:TC, array['c-7a']);
reset role;
select _as(:TC);
select _t(_n('select * from public.students') = 1 and (select id from public.students) = :S3, '8: 5-A yetkisi kaldırılınca 5-A öğrencileri hemen görünmez');
reset role;
select _as(:ADMIN);
select admin_set_teacher_active(:TA, false);
reset role;
select _as(:TA);
select _t(_n('select * from public.students') = 0 and _n('select * from public.teacher_classes') = 0, '8: erişimi kapatılan öğretmen hiçbir şey göremez');
select _t(_n('select * from public.lesson_materials') = 0, '8: kapatılan öğretmen kendi eklediği materyali de göremez');
reset role;
select _t((select count(*) from public.teacher_class_access where teacher_id = :TA) = 0, '8: erişim kapatılınca sınıf yetkileri silindi');
select _as(:ADMIN);
select admin_set_teacher_active(:TA, true);
reset role;
select _as(:TA);
select _t(_n('select * from public.students') = 0, '8: yeniden açılan öğretmen, yönetici sınıf atayana kadar öğrenci göremez');
reset role;

-- ---------- Yönetici eski içeriği sınıfa atar ----------
select _as(:ADMIN);
select admin_set_class_id('lesson_materials', '3a000000-0000-0000-0000-000000000001', 'c-6b');
reset role;
select _as(:TB);
select _t(_n('select * from public.lesson_materials') = 1, 'atanan eski materyal 6-B öğretmenine görünür');
select _t(_n($$select * from storage.objects where name = 'ders-notlari/eski.png'$$) = 1, 'atanan eski materyalin dosyası 6-B öğretmenine açılır');
reset role;
select _as(:U2);
select _t(_n('select * from public.lesson_materials') = 1, 'atanan eski materyal 6-B öğrencisine görünür');
reset role;
select _as(:TC);
select _t(_n('select * from public.lesson_materials') = 0, 'atanan eski materyal 7-A öğretmenine görünmez');
reset role;

-- ---------- Öğretmen kendi sınıfları arasında öğrenci taşır ----------
select _as(:ADMIN);
select admin_set_teacher_classes(:TC, array['c-5a', 'c-7a']);
reset role;
select _as(:TC);
select teacher_move_student_class(:S3, 'c-5a');
select _t((select array_agg(class_id) from public.class_students where student_id = :S3) = array['c-5a'],
  'taşıma: öğretmen kendi iki sınıfı arasında öğrenciyi taşıyabilir (sınıfsız kalmaz)');
select _t(_n('select * from public.students where id = ' || quote_literal(:S3)) = 1, 'taşıma: taşınan öğrenci öğretmene görünmeye devam eder');
select _t(_rows($$select teacher_move_student_class('5a000000-0000-0000-0000-000000000002', 'c-5a')$$) = -1,
  'taşıma: başka sınıfın (6-B) öğrencisi kendi sınıfına çekilemez');
select _t(_rows($$select teacher_move_student_class('5a000000-0000-0000-0000-000000000003', 'c-6b')$$) = -1,
  'taşıma: yetkisiz sınıfa (6-B) taşınamaz');
-- Öğrenciyi tamamen silmek yalnızca yönetici
select _t(_rows('delete from public.students where id = ' || quote_literal(:S3)) = 0, 'silme: öğretmen öğrenci kaydını doğrudan silemez');
select _t(_rows($$select teacher_delete_student('5a000000-0000-0000-0000-000000000003')$$) = -1, 'silme: öğretmen silme RPC''sini çağıramaz');
reset role;
select _t((select count(*) from public.students where id = :S3) = 1, 'silme: öğrenci kaydı duruyor');
select _t((select array_agg(class_id) from public.class_students where student_id = :S2) = array['c-6b'], 'taşıma: 6-B öğrencisinin sınıfı değişmedi');

-- ---------- Öğrenci kendi teslimine puan veremez ----------
select _as(:U1);
select _rows($$update public.homework_submissions set teacher_points = 100, status = 'reviewed', teacher_note = 'Harika'
  where student_id = '5a000000-0000-0000-0000-000000000001'$$);
reset role;
select _t(not exists (select 1 from public.homework_submissions where student_id = :S1
  and (teacher_points <> 0 or status <> 'submitted' or teacher_note is not null)), 'teslim: öğrenci kendine puan/durum/not veremez');
select _as(:U1);
select _rows($$update public.homework_submissions set answer_text = 'yeni cevap', status = 'submitted'
  where student_id = '5a000000-0000-0000-0000-000000000001'$$);
reset role;
select _t((select answer_text from public.homework_submissions where student_id = :S1 limit 1) = 'yeni cevap', 'teslim: öğrenci kendi cevabını güncelleyebilir');
select _as(:ADMIN);
select _t(_rows($$update public.homework_submissions set teacher_points = 7, status = 'reviewed'
  where student_id = '5a000000-0000-0000-0000-000000000001'$$) >= 1, 'teslim: yönetici/öğretmen puan verebilir');
reset role;
select _t((select teacher_points from public.homework_submissions where student_id = :S1 limit 1) = 7, 'teslim: öğretmen puanı kaydedildi');
select _as(:U1);
select _rows($$update public.homework_submissions set teacher_note = 'hile', teacher_points = 0
  where student_id = '5a000000-0000-0000-0000-000000000001'$$);
reset role;
select _t((select teacher_points from public.homework_submissions where student_id = :S1 limit 1) = 7, 'teslim: öğrenci öğretmen puanını silemez');

-- 9) Yönetici yetkisi korunur
select _as(:ADMIN);
select _t(_n('select * from public.students') = 5, '9: yönetici (yeni öğrenci dahil) tüm öğrencileri görmeye devam eder');
select _t(_rows($$select admin_set_teacher_active('40b5f596-62ce-42f8-a84a-f66f2043339e', false)$$) = -1, '9: yönetici kendini kapatamaz');
reset role;

rollback;
\echo 'class_access_rls: tüm kontroller geçti'
