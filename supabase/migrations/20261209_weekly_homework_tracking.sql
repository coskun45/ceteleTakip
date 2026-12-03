-- Haftalık ödev takibi: sınıf(lar)a verilen başlıklı ödevler, haftalara göre arşiv, öğrenci bazlı durum.
--
-- Ne yapar:
--   * homework_assignments: bir haftalık ödev (başlık, açıklama, hafta [Pazartesi], son teslim, dosya,
--     oluşturan, arşiv bilgisi). Silinmez; "silme" = arşivleme (archived_at).
--   * homework_assignment_classes: ödevin verildiği sınıflar. class_id'de FK YOKTUR ve sınıf adı kopyalanır:
--     sınıf silinse bile geçmiş haftaların kaydı ve sınıf adı veritabanında korunur ve yönetici görür.
--     (Diğer öğrenci verilerinde olduğu gibi, silinen sınıfın öğretmeni sınıf yetkisiyle birlikte erişimi kaybeder.)
--   * "Ödevleri sıfırla" (yalnızca yönetici) haftalık ödevleri de siler; yönetici bu tablodan silebilir.
--   * homeworks.assignment_id / homeworks.class_id: her öğrenciye bugünkü gibi bir homeworks satırı açılır ve
--     haftalık ödeve bağlanır. Gönderim (homework_submissions), değerlendirme (homework_reviews + medya),
--     puan ve düzeltme akışı DEĞİŞMEZ; haftalık durum bu kayıtlardan türetilir. Satır student_id'ye bağlı
--     olduğu için öğrenci sınıf değiştirse de geçmiş kaybolmaz.
--   * Aynı öğrenciye aynı haftalık ödev iki kez atanamaz (kısmi UNIQUE indeks); aynı hafta + aynı sınıf +
--     aynı başlık reddedilir; çift tıklamada aynı client_request_id mevcut ödevi döndürür.
--   * Yazma yalnızca RPC'lerle: teacher_create_weekly_homework, teacher_assign_weekly_homework_missing,
--     teacher_set_weekly_homework_archived. Öğretmen yalnızca yetkili olduğu sınıflara ödev verir ve
--     yalnızca o sınıfların haftalık ödev listesini görür; yönetici hepsini görür; öğrenci yalnızca kendi
--     ödevlerini görür.
--   * Haftalık ödeve bağlı homeworks satırını yalnızca yönetici silebilir (öğretmen arşivler).
--
-- Kayıt silmez. Başta yedek tablo oluşturur. Güvenle tekrar çalıştırılabilir.
-- 20261205_class_based_access.sql ve 20261208_class_students_multi_class.sql'den SONRA çalışır.
-- Yeni index.html ile BİRLİKTE yayına alınmalıdır (eski istemci yeni tabloları kullanmaz ama bozulmaz).

begin;

-------------------------------------------------------------------------------
-- 0) Yedek
-------------------------------------------------------------------------------
create table if not exists public.homeworks_backup_20261209 as table public.homeworks;
alter table public.homeworks_backup_20261209 enable row level security;

-------------------------------------------------------------------------------
-- 1) Şema
-------------------------------------------------------------------------------
create table if not exists public.homework_assignments (
  id                uuid primary key default gen_random_uuid(),
  title             text not null check (length(btrim(title)) between 1 and 200),
  description       text not null default '' check (length(description) <= 20000),
  week_start        date not null check (extract(isodow from week_start) = 1),
  week_end          date generated always as (week_start + 6) stored,
  due_date          date,
  file_path         text,
  file_name         text,
  created_by        uuid default auth.uid(),
  created_by_name   text,
  client_request_id uuid unique,
  created_at        timestamptz not null default now(),
  archived_at       timestamptz,
  archived_by       uuid
);
create index if not exists homework_assignments_week_idx on public.homework_assignments (week_start desc, created_at desc);

create table if not exists public.homework_assignment_classes (
  assignment_id uuid not null references public.homework_assignments(id) on delete cascade,
  class_id      text not null,
  class_name    text,
  primary key (assignment_id, class_id)
);
create index if not exists homework_assignment_classes_class_idx on public.homework_assignment_classes (class_id);

alter table public.homeworks add column if not exists assignment_id uuid;
alter table public.homeworks add column if not exists class_id text;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'homeworks_assignment_id_fkey') then
    alter table public.homeworks add constraint homeworks_assignment_id_fkey
      foreign key (assignment_id) references public.homework_assignments(id) on delete set null;
  end if;
end $$;
create unique index if not exists homeworks_assignment_student_uniq
  on public.homeworks (assignment_id, student_id) where assignment_id is not null;

-------------------------------------------------------------------------------
-- 2) Yetki yardımcıları (security definer: RLS döngüsüne girmez)
-------------------------------------------------------------------------------
-- Personel: ödevin sınıflarından en az birine yetkili (yönetici her zaman).
create or replace function public.can_access_weekly_assignment(p_assignment_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select p_assignment_id is not null and (
    public.is_admin()
    or (public.is_active_teacher() and exists (
          select 1 from public.homework_assignment_classes ac
          where ac.assignment_id = p_assignment_id and public.can_access_class(ac.class_id))));
$$;

-- Öğrenci/veli: bu haftalık ödev kendisine (çocuğuna) atanmış.
create or replace function public.has_own_weekly_assignment(p_assignment_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.homeworks h
                 where h.assignment_id = p_assignment_id
                   and (public.is_own_student(h.student_id) or public.is_guardian_of(h.student_id)));
$$;

-------------------------------------------------------------------------------
-- 3) RLS: yalnızca okuma; yazma RPC ile
-------------------------------------------------------------------------------
alter table public.homework_assignments enable row level security;
alter table public.homework_assignment_classes enable row level security;

revoke all on public.homework_assignments, public.homework_assignment_classes from anon;
revoke insert, update, delete on public.homework_assignments, public.homework_assignment_classes from authenticated;
grant select on public.homework_assignments, public.homework_assignment_classes to authenticated;
-- Yalnızca yöneticinin "Ödevleri sıfırla" işlemi için (politika aşağıda: is_admin).
grant delete on public.homework_assignments to authenticated;

do $$
declare t text;
declare r record;
begin
  foreach t in array array['homework_assignments', 'homework_assignment_classes'] loop
    for r in select policyname from pg_policies where schemaname = 'public' and tablename = t loop
      execute format('drop policy if exists %I on public.%I', r.policyname, t);
    end loop;
  end loop;
end $$;

create policy homework_assignments_staff_select on public.homework_assignments for select to authenticated
  using (public.can_access_weekly_assignment(id));
create policy homework_assignments_student_select on public.homework_assignments for select to authenticated
  using (public.has_own_weekly_assignment(id));
create policy homework_assignments_admin_delete on public.homework_assignments for delete to authenticated
  using (public.is_admin());

-- Sınıf satırı: personel yalnızca yetkili sınıfının satırını; öğrenci kendi ödevinin satırlarını görür.
create policy homework_assignment_classes_staff_select on public.homework_assignment_classes for select to authenticated
  using (public.is_admin() or public.can_access_class(class_id));
create policy homework_assignment_classes_student_select on public.homework_assignment_classes for select to authenticated
  using (public.has_own_weekly_assignment(assignment_id));

-------------------------------------------------------------------------------
-- 4) homeworks koruması: haftalık ödeve bağlı satırlar
-------------------------------------------------------------------------------
-- * Silme yalnızca yönetici (öğretmen arşivler). Sunucu bakımı (auth.uid() yok) serbest.
-- * Bağlantı (assignment_id / class_id) sonradan değiştirilemez (yönetici hariç).
-- * Doğrudan insert'te bağlantı geçerli olmalı: sınıf ödevin sınıflarından biri, öğretmen o sınıfa yetkili.
create or replace function public.homeworks_weekly_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.is_admin() then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'DELETE' then
    if old.assignment_id is not null then
      raise exception 'Haftalık takipteki ödev silinemez; Haftalık Takip sayfasından arşivleyin.' using errcode = '42501';
    end if;
    return old;
  elsif tg_op = 'UPDATE' then
    if new.assignment_id is distinct from old.assignment_id or new.class_id is distinct from old.class_id then
      raise exception 'Haftalık ödev bağlantısı değiştirilemez.' using errcode = '42501';
    end if;
    return new;
  end if;
  -- INSERT
  if new.assignment_id is not null and not (
       new.class_id is not null and public.can_access_class(new.class_id)
       and exists (select 1 from public.homework_assignment_classes ac
                   where ac.assignment_id = new.assignment_id and ac.class_id = new.class_id)
       and exists (select 1 from public.class_students cs
                   where cs.class_id = new.class_id and cs.student_id = new.student_id)) then
    raise exception 'Geçersiz haftalık ödev bağlantısı.' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.homeworks_weekly_guard() from public, anon, authenticated;
drop trigger if exists homeworks_weekly_guard on public.homeworks;
create trigger homeworks_weekly_guard before insert or update or delete on public.homeworks
  for each row execute function public.homeworks_weekly_guard();

-------------------------------------------------------------------------------
-- 5) RPC'ler
-------------------------------------------------------------------------------
create or replace function public.teacher_create_weekly_homework(
  p_request_id uuid, p_title text, p_description text, p_week_start date, p_due_date date,
  p_class_ids text[], p_file_path text default null, p_file_name text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id      uuid;
  v_title   text := btrim(coalesce(p_title, ''));
  v_week    date;
  v_classes text[];
  v_cid     text;
  v_name    text;
  v_path    text := nullif(btrim(coalesce(p_file_path, '')), '');
  v_norm    text;
  v_today   date := (now() at time zone 'Europe/Berlin')::date;  -- uygulamanın yerel günü (sunucu UTC)
begin
  if not public.is_active_teacher() then
    raise exception 'Ödev vermek için öğretmen yetkisi gerekir.' using errcode = '42501';
  end if;
  if v_title = '' then
    raise exception 'Ödev başlığı gerekli.';
  end if;
  if length(v_title) > 200 then
    raise exception 'Ödev başlığı en fazla 200 karakter olabilir.';
  end if;
  if length(coalesce(p_description, '')) > 20000 then
    raise exception 'Açıklama çok uzun (en fazla 20000 karakter, dosya listesi dahil).';
  end if;
  -- Mükerrer kontrolü için: kenar boşlukları atılır, iç boşluklar teke indirilir, küçük harf (istemciyle aynı kural).
  v_norm := lower(regexp_replace(v_title, '\s+', ' ', 'g'));
  if p_week_start is null then
    raise exception 'Ödevin verildiği hafta gerekli.';
  end if;
  v_week := p_week_start - (extract(isodow from p_week_start)::int - 1);
  if p_due_date is not null and p_due_date < v_week then
    raise exception 'Son teslim tarihi haftanın başlangıcından önce olamaz.';
  end if;

  select array_agg(distinct btrim(c)) into v_classes
  from unnest(coalesce(p_class_ids, '{}'::text[])) c where c is not null and btrim(c) <> '';
  if v_classes is null or cardinality(v_classes) = 0 then
    raise exception 'En az bir sınıf seçin.';
  end if;

  -- Çift tıklama / ağ tekrarı: aynı istek kimliği mevcut ödevi döndürür.
  if p_request_id is not null then
    select id into v_id from public.homework_assignments where client_request_id = p_request_id;
    if v_id is not null then
      if not public.can_access_weekly_assignment(v_id) then
        raise exception 'Bu ödeve erişim yetkiniz yok.' using errcode = '42501';
      end if;
      return v_id;
    end if;
  end if;

  foreach v_cid in array v_classes loop
    if not public.can_access_class(v_cid) then
      raise exception 'Bu sınıfa ödev verme yetkiniz yok.' using errcode = '42501';
    end if;
    if not exists (select 1 from public.teacher_classes where id = v_cid) then
      raise exception 'Sınıf bulunamadı.';
    end if;
  end loop;

  -- Dosya: yalnızca seçilen sınıflardan birinin klasörü (c/<sınıf>/…); yönetici yonetici/… da kullanabilir.
  if v_path is not null then
    if strpos(v_path, '..') > 0 or not (
         (split_part(v_path, '/', 1) = 'c' and split_part(v_path, '/', 2) = any(v_classes) and split_part(v_path, '/', 3) <> '')
         or (public.is_admin() and split_part(v_path, '/', 1) = 'yonetici')) then
      raise exception 'Geçersiz dosya yolu.' using errcode = '42501';
    end if;
  end if;

  if exists (
    select 1 from public.homework_assignments a
    join public.homework_assignment_classes ac on ac.assignment_id = a.id
    where a.archived_at is null and a.week_start = v_week and ac.class_id = any(v_classes)
      and lower(regexp_replace(btrim(a.title), '\s+', ' ', 'g')) = v_norm) then
    raise exception 'Bu hafta seçilen sınıfa aynı başlıklı ödev zaten verilmiş.' using errcode = '23505';
  end if;

  select nullif(btrim(full_name), '') into v_name from public.profiles where id = auth.uid();

  insert into public.homework_assignments (title, description, week_start, due_date, file_path, file_name,
                                           created_by, created_by_name, client_request_id)
  values (v_title, coalesce(p_description, ''), v_week, p_due_date, v_path,
          case when v_path is null then null else left(p_file_name, 200) end,
          auth.uid(), coalesce(v_name, 'Öğretmen'), p_request_id)
  returning id into v_id;

  insert into public.homework_assignment_classes (assignment_id, class_id, class_name)
  select v_id, c.id, c.name from public.teacher_classes c where c.id = any(v_classes);

  -- Sınıfların bütün öğrencilerine birer ödev satırı (birden çok seçili sınıftaki öğrenci tek satır alır).
  insert into public.homeworks (student_id, title, description, file_path, file_name, assigned_at, due_date,
                                assignment_id, class_id)
  select distinct on (cs.student_id) cs.student_id, v_title, coalesce(p_description, ''), v_path,
         case when v_path is null then null else left(p_file_name, 200) end,
         case when v_today between v_week and v_week + 6 then v_today else v_week end,
         p_due_date, v_id, cs.class_id
  from public.class_students cs
  where cs.class_id = any(v_classes)
  order by cs.student_id, cs.class_id
  on conflict (assignment_id, student_id) where assignment_id is not null do nothing;

  return v_id;
end;
$$;

-- Ödev verildikten sonra sınıfa katılan öğrencilere de ver ("Eksiklere de ver").
create or replace function public.teacher_assign_weekly_homework_missing(p_assignment_id uuid)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_a public.homework_assignments%rowtype;
  v_n integer;
begin
  if not public.is_active_teacher() then
    raise exception 'Yetkiniz yok.' using errcode = '42501';
  end if;
  select * into v_a from public.homework_assignments where id = p_assignment_id;
  if not found then
    raise exception 'Haftalık ödev bulunamadı.';
  end if;
  if not public.can_access_weekly_assignment(p_assignment_id) then
    raise exception 'Bu ödeve erişim yetkiniz yok.' using errcode = '42501';
  end if;
  if v_a.archived_at is not null then
    raise exception 'Arşivlenmiş ödeve öğrenci eklenemez.';
  end if;

  insert into public.homeworks (student_id, title, description, file_path, file_name, assigned_at, due_date,
                                assignment_id, class_id)
  select distinct on (cs.student_id) cs.student_id, v_a.title, v_a.description, v_a.file_path, v_a.file_name,
         (now() at time zone 'Europe/Berlin')::date, v_a.due_date, v_a.id, cs.class_id
  from public.homework_assignment_classes ac
  join public.class_students cs on cs.class_id = ac.class_id
  where ac.assignment_id = p_assignment_id
    and public.can_access_class(ac.class_id)
    and not exists (select 1 from public.homeworks h where h.assignment_id = p_assignment_id and h.student_id = cs.student_id)
  order by cs.student_id, cs.class_id
  on conflict (assignment_id, student_id) where assignment_id is not null do nothing;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

-- Arşivle / geri al. Kayıt silinmez.
create or replace function public.teacher_set_weekly_homework_archived(p_assignment_id uuid, p_archived boolean)
returns void language plpgsql security definer set search_path = public as $$
declare v_a public.homework_assignments%rowtype;
begin
  if not public.is_active_teacher() then
    raise exception 'Yetkiniz yok.' using errcode = '42501';
  end if;
  select * into v_a from public.homework_assignments where id = p_assignment_id for update;
  if not found then
    raise exception 'Haftalık ödev bulunamadı.';
  end if;
  -- Yönetici; ödevin TÜM sınıflarına yetkili öğretmen; ya da ödevi oluşturan (hâlâ bir sınıfına yetkiliyse).
  if not (public.is_admin()
          or not exists (select 1 from public.homework_assignment_classes ac
                         where ac.assignment_id = p_assignment_id and not public.can_access_class(ac.class_id))
          or (v_a.created_by = auth.uid() and public.can_access_weekly_assignment(p_assignment_id))) then
    raise exception 'Bu ödevi arşivleme yetkiniz yok.' using errcode = '42501';
  end if;
  update public.homework_assignments
     set archived_at = case when coalesce(p_archived, true) then coalesce(archived_at, now()) else null end,
         archived_by = case when coalesce(p_archived, true) then coalesce(archived_by, auth.uid()) else null end
   where id = p_assignment_id;
end;
$$;

-- Yönetici sıfırlaması (20261205 sürümü + haftalık ödevler): ödevler silinince haftalık ödevler de silinir,
-- aksi halde haftalık takip öğrencileri "Atanmadı" gösterip eski ödevleri yeniden dağıtmayı önerirdi.
create or replace function public.reset_student_tracking(reset_daily boolean default false, reset_targets boolean default false,
  reset_weekly_goals boolean default false, reset_homeworks boolean default false)
returns text language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'Bu işlem yalnızca yönetici tarafından yapılabilir.' using errcode = '42501';
  end if;
  if reset_daily then delete from public.daily_activity_logs where true; end if;
  if reset_targets then
    delete from public.student_activity_targets where true;
    delete from public.student_target_assignments where true;
  end if;
  if reset_weekly_goals then delete from public.weekly_goals where true; end if;
  if reset_homeworks then
    delete from public.homework_submissions where true;
    delete from public.homeworks where true;
    delete from public.homework_assignments where true;
  end if;
  return 'Seçilen kayıtlar sıfırlandı.';
end;
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'reset_student_tracking(boolean,boolean,boolean,boolean)',
    'can_access_weekly_assignment(uuid)', 'has_own_weekly_assignment(uuid)',
    'teacher_create_weekly_homework(uuid,text,text,date,date,text[],text,text)',
    'teacher_assign_weekly_homework_missing(uuid)',
    'teacher_set_weekly_homework_archived(uuid,boolean)']
  loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

commit;

notify pgrst, 'reload schema';
