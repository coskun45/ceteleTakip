-- Ödev değerlendirme geçmişi: öğretmen geri bildirimi (yazılı açıklama + fotoğraf / ses / video).
--
-- Ne yapar:
--   * homework_reviews: her değerlendirme ayrı satırdır (tarih, öğretmen, karar, puan, açıklama).
--     Öğrenci ödevi yeniden gönderdiğinde homework_submissions satırı güncellenir ama
--     değerlendirmeler bu tabloda kalır: geçmiş silinmez.
--   * homework_review_media: değerlendirmeye eklenen dosyalar (yol, tür, MIME, boyut, öğretmen).
--     Dosyalar private 'ogrenci-dosyalari' bucket'ında s/<student_id>/odev_degerlendirme/<review_id>/
--     altında durur; okuma/yazma 20261205'teki storage_can_read/storage_can_write ile sınıf yetkisine bağlıdır.
--   * teacher_submit_homework_review RPC'si: yetki + dosya kurallarını kontrol eder, değerlendirmeyi ve
--     dosya kayıtlarını ekler, teslimin durumunu (reviewed / revision_requested) tek işlemde günceller.
--   * Tablolara doğrudan yazma yoktur (yalnızca RPC); geçmişi yalnızca yönetici silebilir.
--   * Bucket dosya boyutu üst sınırı 50 MB (Supabase ücretsiz planı sınırı).
--
-- Kayıt silmez. Güvenle tekrar çalıştırılabilir. 20261205_class_based_access.sql'den SONRA çalışır.
-- Yeni index.html ile birlikte yayına alınmalıdır (eski istemci yeni tabloları kullanmaz ama bozulmaz).

begin;

create table if not exists public.homework_reviews (
  id                      uuid primary key default gen_random_uuid(),
  submission_id           uuid not null references public.homework_submissions(id) on delete cascade,
  homework_id             uuid not null,
  student_id              uuid not null,
  teacher_id              uuid default auth.uid(),
  teacher_name            text,
  decision                text not null check (decision in ('approved', 'revision')),
  points                  integer check (points is null or points between 0 and 100),
  note                    text check (note is null or length(note) <= 5000),
  submission_submitted_at timestamptz,
  created_at              timestamptz not null default now()
);
create index if not exists homework_reviews_submission_idx on public.homework_reviews (submission_id, created_at desc);
create index if not exists homework_reviews_student_idx on public.homework_reviews (student_id, created_at desc);
create index if not exists homework_reviews_homework_idx on public.homework_reviews (homework_id);

create table if not exists public.homework_review_media (
  id          uuid primary key default gen_random_uuid(),
  review_id   uuid not null references public.homework_reviews(id) on delete cascade,
  student_id  uuid not null,
  homework_id uuid not null,
  teacher_id  uuid,
  kind        text not null check (kind in ('image', 'audio', 'video')),
  file_path   text not null,
  file_name   text,
  mime_type   text,
  size_bytes  bigint check (size_bytes is null or size_bytes >= 0),
  sort_order  integer not null default 0,
  created_at  timestamptz not null default now(),
  constraint homework_review_media_size_chk check (
    size_bytes is null
    or (kind = 'image' and size_bytes <= 15 * 1024 * 1024)
    or (kind = 'audio' and size_bytes <= 20 * 1024 * 1024)
    or (kind = 'video' and size_bytes <= 50 * 1024 * 1024))
);
create index if not exists homework_review_media_review_idx on public.homework_review_media (review_id, sort_order);
create index if not exists homework_review_media_student_idx on public.homework_review_media (student_id);

alter table public.homework_reviews enable row level security;
alter table public.homework_review_media enable row level security;

-- Doğrudan yazma yok: değerlendirme yalnızca RPC ile eklenir. Silme yalnızca yönetici (RLS).
revoke all on public.homework_reviews, public.homework_review_media from anon;
revoke insert, update, delete on public.homework_reviews, public.homework_review_media from authenticated;
grant select, delete on public.homework_reviews, public.homework_review_media to authenticated;

do $$
declare t text;
declare r record;
begin
  foreach t in array array['homework_reviews', 'homework_review_media'] loop
    for r in select policyname from pg_policies where schemaname = 'public' and tablename = t loop
      execute format('drop policy if exists %I on public.%I', r.policyname, t);
    end loop;
    -- Öğretmen: yalnızca yetkili olduğu sınıflardaki öğrenciler.
    execute format('create policy %I on public.%I for select to authenticated using (public.can_access_student(student_id))',
                   t || '_staff_select', t);
    -- Öğrenci yalnızca kendi, veli yalnızca çocuğunun değerlendirmelerini görür.
    execute format('create policy %I on public.%I for select to authenticated using (public.is_own_student(student_id) or public.is_guardian_of(student_id))',
                   t || '_student_select', t);
    execute format('create policy %I on public.%I for delete to authenticated using (public.is_admin())',
                   t || '_admin_delete', t);
  end loop;
end $$;

create or replace function public.teacher_submit_homework_review(
  p_review_id uuid, p_submission_id uuid, p_decision text, p_points integer, p_note text, p_media jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_sub      public.homework_submissions%rowtype;
  v_prefix   text;
  v_note     text := nullif(btrim(coalesce(p_note, '')), '');
  v_name     text;
  v_media    jsonb := coalesce(p_media, '[]'::jsonb);
  v_item     jsonb;
  v_kind     text;
  v_path     text;
  v_mime     text;
  v_size     bigint;
  v_i        integer := 0;
  v_images   integer := 0;
  v_videos   integer := 0;
  v_audios   integer := 0;
begin
  if not public.is_active_teacher() then
    raise exception 'Ödev değerlendirmek için öğretmen yetkisi gerekir.' using errcode = '42501';
  end if;
  if p_review_id is null then
    raise exception 'Değerlendirme kimliği eksik.';
  end if;
  if p_decision not in ('approved', 'revision') then
    raise exception 'Geçersiz karar.';
  end if;
  if p_points is not null and (p_points < 0 or p_points > 100) then
    raise exception 'Puan 0 ile 100 arasında olmalıdır.';
  end if;
  if v_note is not null and length(v_note) > 5000 then
    raise exception 'Açıklama en fazla 5000 karakter olabilir.';
  end if;

  select * into v_sub from public.homework_submissions where id = p_submission_id for update;
  if not found then
    raise exception 'Ödev teslimi bulunamadı.';
  end if;
  if not public.can_access_student(v_sub.student_id) then
    raise exception 'Bu öğrencinin ödevini değerlendirme yetkiniz yok.' using errcode = '42501';
  end if;

  if jsonb_typeof(v_media) <> 'array' then
    raise exception 'Geçersiz dosya listesi.';
  end if;
  v_prefix := 's/' || v_sub.student_id::text || '/odev_degerlendirme/' || p_review_id::text || '/';

  for v_item in select value from jsonb_array_elements(v_media) loop
    v_kind := v_item ->> 'kind';
    v_path := v_item ->> 'path';
    v_mime := lower(coalesce(v_item ->> 'mime', ''));
    v_size := nullif(v_item ->> 'size', '')::bigint;
    if v_kind not in ('image', 'audio', 'video') then
      raise exception 'Geçersiz dosya türü: %', coalesce(v_kind, '-');
    end if;
    if v_path is null or left(v_path, length(v_prefix)) <> v_prefix or strpos(v_path, '..') > 0
       or length(v_path) <= length(v_prefix) then
      raise exception 'Geçersiz dosya yolu.' using errcode = '42501';
    end if;
    if v_mime <> '' and v_mime not like v_kind || '/%' then
      raise exception 'Dosya türü uyuşmuyor: %', v_mime;
    end if;
    -- HEIC/HEIF çoğu tarayıcıda görüntülenemez; istemci yüklemeden önce JPEG'e çevirir.
    if v_mime in ('image/heic', 'image/heif') or lower(v_path) ~ '\.(heic|heif)$' then
      raise exception 'HEIC fotoğraf kabul edilmez; JPG olarak gönderin.';
    end if;
    if v_size is not null and (
         (v_kind = 'image' and v_size > 15 * 1024 * 1024)
      or (v_kind = 'audio' and v_size > 20 * 1024 * 1024)
      or (v_kind = 'video' and v_size > 50 * 1024 * 1024)) then
      raise exception 'Dosya boyutu sınırı aşıldı.';
    end if;
    if v_kind = 'image' then v_images := v_images + 1;
    elsif v_kind = 'video' then v_videos := v_videos + 1;
    else v_audios := v_audios + 1;
    end if;
  end loop;
  if v_images > 10 or v_videos > 3 or v_audios > 5 then
    raise exception 'Bir değerlendirmeye en fazla 10 fotoğraf, 3 video ve 5 ses kaydı eklenebilir.';
  end if;

  select nullif(btrim(full_name), '') into v_name from public.profiles where id = auth.uid();

  insert into public.homework_reviews (id, submission_id, homework_id, student_id, teacher_id, teacher_name,
                                       decision, points, note, submission_submitted_at)
  values (p_review_id, v_sub.id, v_sub.homework_id, v_sub.student_id, auth.uid(), coalesce(v_name, 'Öğretmen'),
          p_decision, p_points, v_note, v_sub.submitted_at);

  for v_item in select value from jsonb_array_elements(v_media) loop
    insert into public.homework_review_media (review_id, student_id, homework_id, teacher_id, kind,
                                              file_path, file_name, mime_type, size_bytes, sort_order)
    values (p_review_id, v_sub.student_id, v_sub.homework_id, auth.uid(), v_item ->> 'kind',
            v_item ->> 'path', left(v_item ->> 'name', 200), nullif(lower(coalesce(v_item ->> 'mime', '')), ''),
            nullif(v_item ->> 'size', '')::bigint, v_i);
    v_i := v_i + 1;
  end loop;

  -- Mevcut ödev akışı (Onay Bekleyen / Düzeltilecekler / Tamamlanan) bu alanlara göre çalışır.
  update public.homework_submissions
     set status = case when p_decision = 'approved' then 'reviewed' else 'revision_requested' end,
         teacher_points = p_points,
         teacher_note = case when p_decision = 'approved' then v_note
                             else coalesce(v_note, 'Öğretmen ödevini inceledi ve düzeltme istedi.') end
   where id = v_sub.id;

  return p_review_id;
end;
$$;

revoke all on function public.teacher_submit_homework_review(uuid, uuid, text, integer, text, jsonb) from public, anon;
grant execute on function public.teacher_submit_homework_review(uuid, uuid, text, integer, text, jsonb) to authenticated;

-- Dosya boyutu üst sınırı (Supabase ücretsiz planı: 50 MB). Tür kontrolü istemci + RPC'de yapılır;
-- bucket'a MIME kısıtı konmaz, çünkü öğrenci/ders dosyaları (pdf, doc vb.) aynı bucket'ı kullanır.
update storage.buckets set file_size_limit = 50 * 1024 * 1024
where id = 'ogrenci-dosyalari' and (file_size_limit is null or file_size_limit > 50 * 1024 * 1024);

commit;

notify pgrst, 'reload schema';
