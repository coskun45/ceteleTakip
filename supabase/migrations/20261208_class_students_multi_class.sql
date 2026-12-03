-- Öğrenci birden çok sınıfta olabilir + sınıf üyeliklerinin kaybolmasına karşı korumalar.
--
-- Sorun (2026-12): Yeni sınıflara (Sabır, Şükür) eklenen öğrenciler bir süre sonra "kayboluyordu".
-- Kök neden: class_students'ta UNIQUE (student_id) (uq_class_students_student) vardı. Öğrenciler zaten
-- ISIN/Heidelberg'de olduğu için ikinci sınıfa ekleme veritabanında reddediliyordu; eski istemci hatayı
-- yok sayıp üyeliği yalnızca tarayıcıya (localStorage) yazıyordu. Kayıt veritabanına HİÇ yazılmadı;
-- yeni sürüm yalnızca veritabanını okuyunca sınıflar 0 öğrenci gösterdi.
--
-- Ne yapar:
--   * Yedek tabloları oluşturur (class_students, teacher_classes).
--   * UNIQUE (student_id) kaldırılır; UNIQUE (class_id, student_id) korunur (aynı sınıfa iki kez eklenemez).
--   * teacher_add_student_to_class: öğrenciyi mevcut sınıflarından çıkarmadan sınıfa ekler.
--   * teacher_move_student_class: isteğe bağlı p_from_class_id ile yalnızca kaynak sınıftan çıkarır.
--   * teacher_register_student: birden çok sınıf kabul eder.
--   * class_students_audit: her ekleme/çıkarma kim tarafından, ne zaman yapıldı (yalnızca yönetici okur).
--   * teacher_classes.teacher_id → auth.users artık ON DELETE SET NULL (bir hesabın silinmesi tüm
--     sınıfları ve üyelikleri kademeli olarak silmez).
--
-- Kayıt silmez. Güvenle tekrar çalıştırılabilir.
-- Yeni index.html ile BİRLİKTE yayına alınmalıdır (istemci teacher_add_student_to_class RPC'sini çağırır).

begin;

-------------------------------------------------------------------------------
-- 0) Yedekler
-------------------------------------------------------------------------------
create table if not exists public.class_students_backup_20261208 as table public.class_students;
create table if not exists public.teacher_classes_backup_20261208 as table public.teacher_classes;
alter table public.class_students_backup_20261208 enable row level security;
alter table public.teacher_classes_backup_20261208 enable row level security;

-------------------------------------------------------------------------------
-- 1) Öğrenci başına tek sınıf kısıtını kaldır
-------------------------------------------------------------------------------
alter table public.class_students drop constraint if exists uq_class_students_student;
drop index if exists public.uq_class_students_student;

-- Yalnızca student_id üzerindeki başka UNIQUE kısıt/indeksler de kaldırılır.
do $$
declare r record;
begin
  for r in
    select c.conname from pg_constraint c
    where c.conrelid = 'public.class_students'::regclass and c.contype = 'u'
      and (select array_agg(attname::text) from pg_attribute
           where attrelid = c.conrelid and attnum = any(c.conkey)) = array['student_id']
  loop
    execute format('alter table public.class_students drop constraint %I', r.conname);
  end loop;
  for r in
    select i.indexrelid::regclass::text as idx from pg_index i
    where i.indrelid = 'public.class_students'::regclass and i.indisunique and not i.indisprimary
      and i.indnatts = 1
      and (select attname from pg_attribute where attrelid = i.indrelid and attnum = i.indkey[0]) = 'student_id'
      and not exists (select 1 from pg_constraint c where c.conindid = i.indexrelid)
  loop
    execute format('drop index if exists %s', r.idx);
  end loop;
end $$;

-- Aynı (sınıf, öğrenci) çifti tek satır.
do $$
begin
  if not exists (
    select 1 from pg_constraint c
    where c.conrelid = 'public.class_students'::regclass and c.contype in ('u', 'p')
      and (select array_agg(attname order by attname) from pg_attribute
           where attrelid = c.conrelid and attnum = any(c.conkey)) = array['class_id', 'student_id']::name[]
  ) then
    alter table public.class_students add constraint class_students_class_student_uniq unique (class_id, student_id);
  end if;
end $$;

-------------------------------------------------------------------------------
-- 2) Sınıfı silinen hesap yüzünden sınıflar ve üyelikler silinmesin
-------------------------------------------------------------------------------
alter table public.teacher_classes alter column teacher_id drop not null;
alter table public.teacher_classes drop constraint if exists teacher_classes_teacher_id_fkey;
alter table public.teacher_classes add constraint teacher_classes_teacher_id_fkey
  foreign key (teacher_id) references auth.users(id) on delete set null;

-------------------------------------------------------------------------------
-- 3) Denetim kaydı
-------------------------------------------------------------------------------
create table if not exists public.class_students_audit (
  id         bigint generated always as identity primary key,
  op         text not null,
  class_id   text,
  student_id uuid,
  actor      uuid,
  at         timestamptz not null default now()
);
create index if not exists class_students_audit_student_idx on public.class_students_audit (student_id);
create index if not exists class_students_audit_class_idx on public.class_students_audit (class_id);
alter table public.class_students_audit enable row level security;
drop policy if exists class_students_audit_admin_select on public.class_students_audit;
create policy class_students_audit_admin_select on public.class_students_audit for select to authenticated
  using (public.is_admin());
revoke insert, update, delete on public.class_students_audit from anon, authenticated;

create or replace function public.class_students_audit_fn() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    insert into public.class_students_audit (op, class_id, student_id, actor)
    values ('DELETE', old.class_id, old.student_id, auth.uid());
    return old;
  elsif tg_op = 'UPDATE' then
    insert into public.class_students_audit (op, class_id, student_id, actor)
    values ('UPDATE_FROM', old.class_id, old.student_id, auth.uid()),
           ('UPDATE_TO', new.class_id, new.student_id, auth.uid());
    return new;
  end if;
  insert into public.class_students_audit (op, class_id, student_id, actor)
  values ('INSERT', new.class_id, new.student_id, auth.uid());
  return new;
end;
$$;
revoke all on function public.class_students_audit_fn() from public, anon, authenticated;
drop trigger if exists class_students_audit on public.class_students;
create trigger class_students_audit after insert or update or delete on public.class_students
  for each row execute function public.class_students_audit_fn();

-------------------------------------------------------------------------------
-- 4) RPC'ler
-------------------------------------------------------------------------------
-- Öğrenciyi sınıfa ekle (diğer sınıflarına dokunmaz).
create or replace function public.teacher_add_student_to_class(p_student_id uuid, p_class_id text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_active_teacher() then
    raise exception 'Yetkiniz yok.' using errcode = '42501';
  end if;
  if not public.can_access_class(p_class_id) then
    raise exception 'Bu sınıfa yetkiniz yok.' using errcode = '42501';
  end if;
  if not public.can_access_student(p_student_id) then
    raise exception 'Bu öğrenciye yetkiniz yok.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.teacher_classes where id = p_class_id) then
    raise exception 'Sınıf bulunamadı.';
  end if;
  if not exists (select 1 from public.students where id = p_student_id) then
    raise exception 'Öğrenci bulunamadı.';
  end if;
  insert into public.class_students (class_id, student_id) values (p_class_id, p_student_id)
  on conflict (class_id, student_id) do nothing;
end;
$$;

-- Taşıma: p_from_class_id verilirse yalnızca o sınıftan çıkarır; verilmezse (eski istemci)
-- öğrenciyi çağıranın YETKİLİ olduğu diğer sınıflardan çıkarır (başka öğretmenin sınıfına dokunmaz). Önce eklenir, sonra çıkarılır (öğrenci sınıfsız kalmaz).
drop function if exists public.teacher_move_student_class(uuid, text);
create or replace function public.teacher_move_student_class(p_student_id uuid, p_class_id text,
  p_from_class_id text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_active_teacher() then
    raise exception 'Yetkiniz yok.' using errcode = '42501';
  end if;
  if not public.can_access_class(p_class_id) then
    raise exception 'Bu sınıfa yetkiniz yok.' using errcode = '42501';
  end if;
  if not public.can_access_student(p_student_id) then
    raise exception 'Bu öğrenciye yetkiniz yok.' using errcode = '42501';
  end if;
  if p_from_class_id is not null and not public.can_access_class(p_from_class_id) then
    raise exception 'Kaynak sınıfa yetkiniz yok.' using errcode = '42501';
  end if;
  insert into public.class_students (class_id, student_id) values (p_class_id, p_student_id)
  on conflict (class_id, student_id) do nothing;
  if p_from_class_id is not null then
    delete from public.class_students
    where student_id = p_student_id and class_id = p_from_class_id and class_id <> p_class_id;
  else
    delete from public.class_students
    where student_id = p_student_id and class_id <> p_class_id and public.can_access_class(class_id);
  end if;
end;
$$;

-- Yeni öğrenci kaydı: artık birden çok sınıf kabul edilir.
create or replace function public.teacher_register_student(p_user_id uuid, p_full_name text, p_grade integer,
  p_level text, p_class_ids text[])
returns uuid language plpgsql security definer set search_path = public, auth as $$
declare
  v_sid uuid;
  v_cid text;
  v_classes text[] := coalesce(p_class_ids, '{}');
begin
  if not public.is_active_teacher() then
    raise exception 'Öğrenci eklemek için öğretmen yetkisi gerekir.' using errcode = '42501';
  end if;
  if not public.is_admin() and cardinality(v_classes) = 0 then
    raise exception 'Öğrenciyi yetkili olduğunuz en az bir sınıfa eklemelisiniz.';
  end if;
  foreach v_cid in array v_classes loop
    if not public.can_access_class(v_cid) then
      raise exception 'Bu sınıfa öğrenci ekleme yetkiniz yok.' using errcode = '42501';
    end if;
  end loop;
  if not exists (select 1 from auth.users where id = p_user_id) then
    raise exception 'Kullanıcı hesabı bulunamadı.';
  end if;
  if exists (select 1 from public.profiles where id = p_user_id and lower(role) in ('teacher', 'admin')) then
    raise exception 'Bu hesap bir öğretmen hesabıdır.';
  end if;
  -- Yalnızca yeni açılmış (sınıfı/verisi olmayan) hesaplar kaydedilebilir: başka sınıfın öğrencisini ele geçirme engeli.
  select s.id into v_sid from public.students s
  where s.user_id = p_user_id or s.auth_user_id = p_user_id limit 1;
  if v_sid is not null and exists (select 1 from public.class_students where student_id = v_sid)
     and not public.can_access_student(v_sid) then
    raise exception 'Bu öğrenci başka bir sınıfa kayıtlı.' using errcode = '42501';
  end if;

  insert into public.profiles (id, full_name, role) values (p_user_id, p_full_name, 'student')
  on conflict (id) do update set full_name = excluded.full_name, role = 'student'
  where coalesce(public.profiles.role, '') in ('', 'student');

  if v_sid is null then
    insert into public.students (user_id, full_name, grade, quran_level)
    values (p_user_id, p_full_name, p_grade, p_level) returning id into v_sid;
  else
    update public.students set user_id = p_user_id, full_name = p_full_name, grade = p_grade, quran_level = p_level
    where id = v_sid;
  end if;

  insert into public.class_students (class_id, student_id)
  select distinct unnest(v_classes), v_sid
  on conflict (class_id, student_id) do nothing;
  return v_sid;
end;
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'teacher_add_student_to_class(uuid,text)', 'teacher_move_student_class(uuid,text,text)',
    'teacher_register_student(uuid,text,integer,text,text[])']
  loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

commit;

notify pgrst, 'reload schema';
