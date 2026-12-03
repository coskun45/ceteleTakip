-- Ödev değerlendirme geçmişi (20261206) ve uygulama simgesi (20261207) için RLS/RPC testleri.
-- 02_seed_pre_migration.sql + 20261205 + 20261206 + 20261207 uygulanmış veritabanında çalışır.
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
grant execute on function public._as(uuid), public._t(boolean, text), public._rows(text), public._ok(text), public._n(text)
  to authenticated, anon;

\set ADMIN '''40b5f596-62ce-42f8-a84a-f66f2043339e'''
\set TA '''a0000000-0000-0000-0000-00000000000a'''
\set TB '''a0000000-0000-0000-0000-00000000000b'''
\set U1 '''b0000000-0000-0000-0000-000000000001'''
\set U2 '''b0000000-0000-0000-0000-000000000002'''
\set S1 '''5a000000-0000-0000-0000-000000000001'''
\set S2 '''5a000000-0000-0000-0000-000000000002'''
\set R1 '''e0000000-0000-0000-0000-000000000001'''
\set R2 '''e0000000-0000-0000-0000-000000000002'''
\set R3 '''e0000000-0000-0000-0000-000000000003'''

-- Kurulum: öğretmen A → 5-A (öğrenci 1), öğretmen B → 6-B (öğrenci 2).
select _as(:ADMIN);
select admin_set_teacher_classes(:TA, array['c-5a']);
select admin_set_teacher_classes(:TB, array['c-6b']);
reset role;

create temp table _sub as
  select (select id from public.homework_submissions where student_id = :S1 limit 1) s1,
         (select id from public.homework_submissions where student_id = :S2 limit 1) s2;
grant select on _sub to authenticated;

-- ---------- Öğretmen A: kendi sınıfındaki ödevi değerlendirir ----------
select _as(:TA);
select _t(_ok(format($q$select teacher_submit_homework_review(%L, %L, 'revision', 60, 'Son ayeti tekrar et', %L::jsonb)$q$,
  :R1, (select s1 from _sub),
  json_build_array(
    json_build_object('kind', 'image', 'path', 's/' || :S1 || '/odev_degerlendirme/' || :R1 || '/foto_1.jpg', 'mime', 'image/jpeg', 'size', 200000),
    json_build_object('kind', 'image', 'path', 's/' || :S1 || '/odev_degerlendirme/' || :R1 || '/foto_2.jpg', 'mime', 'image/jpeg', 'size', 300000),
    json_build_object('kind', 'audio', 'path', 's/' || :S1 || '/odev_degerlendirme/' || :R1 || '/ses_1.m4a', 'mime', 'audio/mp4', 'size', 90000),
    json_build_object('kind', 'video', 'path', 's/' || :S1 || '/odev_degerlendirme/' || :R1 || '/video_1.mp4', 'mime', 'video/mp4', 'size', 9000000)
  )::text)), '1-6: öğretmen fotoğraf+ses+video+açıklama ile düzeltme ister');
select _t(_n('select * from public.homework_reviews') = 1, 'öğretmen kendi değerlendirmesini görür');
select _t(_n('select * from public.homework_review_media') = 4, 'öğretmen dosya kayıtlarını görür');
select _t((select teacher_name from public.homework_reviews) = 'Öğretmen A', 'değerlendirmede öğretmen adı tutulur');
select _t(_rows($$insert into storage.objects (bucket_id, name) values ('ogrenci-dosyalari', 's/5a000000-0000-0000-0000-000000000001/odev_degerlendirme/e0000000-0000-0000-0000-000000000001/foto_1.jpg')$$) = 1,
  'öğretmen değerlendirme dosyasını öğrencinin klasörüne yükler');
reset role;
select _t((select status from public.homework_submissions where id = (select s1 from _sub)) = 'revision_requested', 'teslim Düzeltilecek durumuna geçti');
select _t((select teacher_points from public.homework_submissions where id = (select s1 from _sub)) = 60, 'puan teslime yazıldı');

-- Hatalı istekler
select _as(:TA);
select _t(not _ok(format($q$select teacher_submit_homework_review(%L, %L, 'approved', null, 'x', '[]'::jsonb)$q$, :R2, (select s2 from _sub))),
  '10: öğretmen A, 6-B öğrencisinin ödevini değerlendiremez');
select _t(not _ok(format($q$select teacher_submit_homework_review(%L, %L, 'approved', null, null, %L::jsonb)$q$, :R2, (select s1 from _sub),
  json_build_array(json_build_object('kind', 'image', 'path', 's/' || :S2 || '/odev_degerlendirme/' || :R2 || '/x.jpg', 'mime', 'image/jpeg'))::text)),
  'başka öğrencinin klasöründeki dosya bağlanamaz');
select _t(not _ok(format($q$select teacher_submit_homework_review(%L, %L, 'approved', null, null, %L::jsonb)$q$, :R2, (select s1 from _sub),
  json_build_array(json_build_object('kind', 'video', 'path', 's/' || :S1 || '/odev_degerlendirme/' || :R2 || '/v.mp4', 'mime', 'video/mp4', 'size', 60 * 1024 * 1024))::text)),
  'boyut sınırı (video 50 MB) aşılamaz');
select _t(not _ok(format($q$select teacher_submit_homework_review(%L, %L, 'approved', null, null, %L::jsonb)$q$, :R2, (select s1 from _sub),
  json_build_array(json_build_object('kind', 'image', 'path', 's/' || :S1 || '/odev_degerlendirme/' || :R2 || '/x.exe', 'mime', 'application/x-msdownload'))::text)),
  'tür uyuşmazlığı reddedilir');
select _t(not _ok(format($q$select teacher_submit_homework_review(%L, %L, 'approved', null, null, %L::jsonb)$q$, :R2, (select s1 from _sub),
  json_build_array(json_build_object('kind', 'image', 'path', 's/' || :S1 || '/odev_degerlendirme/' || :R2 || '/IMG_1.heic', 'mime', 'image/heic'))::text)),
  'HEIC (çoğu tarayıcıda açılmaz) reddedilir');
select _t(not _ok(format($q$select teacher_submit_homework_review(%L, %L, 'approved', 101, null, '[]'::jsonb)$q$, :R2, (select s1 from _sub))),
  'geçersiz puan reddedilir');
select _t(_rows($$insert into public.homework_reviews (submission_id, homework_id, student_id, decision) select id, homework_id, student_id, 'approved' from public.homework_submissions limit 1$$) = -1,
  'tabloya doğrudan yazılamaz (yalnızca RPC)');
select _t(_rows('delete from public.homework_reviews') = 0, 'öğretmen geçmişi silemez');
reset role;

-- ---------- Öğretmen B: başka sınıfın değerlendirmelerini görmez ----------
select _as(:TB);
select _t(_n('select * from public.homework_reviews') = 0 and _n('select * from public.homework_review_media') = 0,
  '10: öğretmen B, 5-A değerlendirmelerini göremez');
select _t(_n($$select * from storage.objects where name like 's/5a000000-0000-0000-0000-000000000001/odev_degerlendirme/%'$$) = 0,
  '10: öğretmen B, 5-A değerlendirme dosyalarını okuyamaz');
reset role;

-- ---------- Öğrenci 1: kendi değerlendirmelerini görür, yeniden gönderince geçmiş kalır ----------
select _as(:U1);
select _t(_n('select * from public.homework_reviews') = 1 and _n('select * from public.homework_review_media') = 4,
  '7: öğrenci kendi değerlendirmesini ve dosyalarını görür');
select _t(_n($$select * from storage.objects where name like 's/5a000000-0000-0000-0000-000000000001/odev_degerlendirme/%'$$) = 1,
  '8: öğrenci değerlendirme dosyasını okuyabilir (signed URL)');
select _t(not _ok(format($q$select teacher_submit_homework_review(%L, %L, 'approved', 100, null, '[]'::jsonb)$q$, :R3, (select s1 from _sub))),
  'öğrenci kendi ödevini onaylayamaz');
select _t(_rows($$update public.homework_submissions set answer_text = 'düzelttim', status = 'submitted' where student_id = '5a000000-0000-0000-0000-000000000001'$$) >= 1,
  'öğrenci ödevi yeniden gönderir');
select _t(_n('select * from public.homework_reviews') = 1, '9: yeniden gönderimde önceki değerlendirme korunur');
select _t(_rows('delete from public.homework_reviews') = 0, 'öğrenci değerlendirmeyi silemez');
reset role;

-- Öğrenci 2 başkasının değerlendirmesini göremez
select _as(:U2);
select _t(_n('select * from public.homework_reviews') = 0 and _n('select * from public.homework_review_media') = 0,
  'öğrenci başkasının değerlendirmesini göremez');
reset role;

-- İkinci değerlendirme (onay) geçmişe eklenir
select _as(:TA);
select _t(_ok(format($q$select teacher_submit_homework_review(%L, %L, 'approved', 95, 'Aferin', '[]'::jsonb)$q$, :R3, (select s1 from _sub))),
  '6: düzeltilecek ödev yeniden değerlendirilir (yalnızca yazılı açıklama)');
select _t(_n('select * from public.homework_reviews') = 2, 'geçmişte iki değerlendirme var');
reset role;
select _t((select status from public.homework_submissions where id = (select s1 from _sub)) = 'reviewed', 'teslim onaylandı');

-- Yönetici geçmişi görür ve silebilir
select _as(:ADMIN);
select _t(_n('select * from public.homework_reviews') = 2, 'yönetici tüm değerlendirmeleri görür');
reset role;

-- ---------- Uygulama simgesi ----------
select _t((select icon_version from public.app_branding where id = 1) = 0 and (select icon_paths from public.app_branding where id = 1) is null,
  'simge: başlangıçta varsayılan');
set local role anon;
select _t(_n('select * from public.app_branding') = 1, 'simge: oturum açmadan okunabilir (manifest, giriş ekranı)');
select _t(_rows('update public.app_branding set icon_version = 99') <= 0, 'simge: anonim kullanıcı değiştiremez');
reset role;

select _as(:TA);
select _t(not _ok($$select admin_set_app_icon('{"512":"icons/x/icon-512.png","192":"icons/x/icon-192.png","180":"icons/x/icon-180.png","32":"icons/x/icon-32.png","maskable512":"icons/x/icon-maskable-512.png"}'::jsonb)$$),
  'simge: öğretmen değiştiremez');
select _t(_rows('update public.app_branding set icon_version = 99') <= 0, 'simge: öğretmen tabloya doğrudan yazamaz');
select _t(_rows($$insert into storage.objects (bucket_id, name) values ('app-assets', 'icons/x/icon-512.png')$$) = -1, 'simge: öğretmen dosya yükleyemez');
reset role;

select _as(:ADMIN);
select _t(_rows($$insert into storage.objects (bucket_id, name) values ('app-assets', 'icons/x/icon-512.png')$$) = 1, 'simge: yönetici dosya yükler');
select _t(not _ok($$select admin_set_app_icon('{"512":"../evil.png"}'::jsonb)$$), 'simge: geçersiz yol reddedilir');
select _t(_ok($$select admin_set_app_icon('{"512":"icons/x/icon-512.png","192":"icons/x/icon-192.png","180":"icons/x/icon-180.png","32":"icons/x/icon-32.png","maskable512":"icons/x/icon-maskable-512.png"}'::jsonb, '#16a34a')$$),
  'simge: yönetici yeni simgeyi kaydeder');
reset role;
select _t((select icon_version from public.app_branding) = 1 and (select icon_paths ->> '192' from public.app_branding) = 'icons/x/icon-192.png',
  'simge: sürüm arttı, yollar kaydedildi');
select _as(:ADMIN);
select _t(_ok($$select admin_set_app_icon(null)$$), 'simge: varsayılana dönülür');
reset role;
select _t((select icon_version from public.app_branding) = 2 and (select icon_paths from public.app_branding) is null,
  'simge: varsayılan, sürüm yine arttı (önbellek aşılır)');
select _t((select public from storage.buckets where id = 'app-assets') = true
      and (select public from storage.buckets where id = 'ogrenci-dosyalari') = false,
  'storage: simge bucket public, öğrenci bucket private kalır');

rollback;
\echo 'reviews_branding_rls: tüm kontroller geçti'
