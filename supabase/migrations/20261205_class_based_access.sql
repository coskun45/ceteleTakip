-- Sınıf bazlı öğretmen yetkilendirmesi (RLS + Storage).
--
-- Ne yapar:
--   * Yönetici rolü: ana öğretmen hesabı profiles.role = 'admin' olur. Yönetici her şeyi görür/yönetir.
--   * teacher_class_access: hangi öğretmenin hangi sınıfa yetkili olduğu. Migration HİÇBİR öğretmene
--     otomatik yetki vermez; yönetici panelden atar (geçişte kimse yanlışlıkla tüm sınıfları görmesin).
--   * profiles.is_active: öğretmenin erişimini geçici kapatma. Pasif hesap hiçbir veri göremez.
--   * lesson_materials / lesson_notes / lesson_sessions: class_id sütunu. Eski kayıtlar NULL kalır =
--     yalnızca yönetici görür, yönetici panelden sınıfa atar.
--   * Bu tablolardaki TÜM eski politikalar (birçoğu `using (true)` idi) kaldırılıp temiz set kurulur.
--   * Storage: ogrenci-dosyalari bucket'ı private olur; dosya okuma/yazma sınıf yetkisine bağlanır.
--     Eski dosyalar storage_object_scope tablosu ile ilgili öğrenci/sınıfa eşlenir.
--   * RPC'ler sınıf yetkisini kontrol eder; teacher_delete_student / reset_student_tracking artık
--     yalnızca yönetici (önceden HERKES çağırabiliyordu).
--
-- Kayıt silmez. Başta yedek tabloları oluşturur. Güvenle tekrar çalıştırılabilir.
-- Yeni index.html ile BİRLİKTE yayına alınmalıdır (eski istemci profiles'a doğrudan yazar).

begin;

-------------------------------------------------------------------------------
-- 0) Yedekler
-------------------------------------------------------------------------------
create table if not exists public.profiles_backup_20261205 as table public.profiles;
create table if not exists public.class_students_backup_20261205 as table public.class_students;
create table if not exists public.teacher_classes_backup_20261205 as table public.teacher_classes;
create table if not exists public.policies_backup_20261205 as
  select schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
  from pg_policies where schemaname in ('public', 'storage');
alter table public.profiles_backup_20261205 enable row level security;
alter table public.class_students_backup_20261205 enable row level security;
alter table public.teacher_classes_backup_20261205 enable row level security;
alter table public.policies_backup_20261205 enable row level security;

-------------------------------------------------------------------------------
-- 1) Şema
-------------------------------------------------------------------------------
alter table public.profiles add column if not exists is_active boolean not null default true;

-- Rol kısıtına 'admin' ekle (mevcut: teacher, student, parent).
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role = any (array['admin', 'teacher', 'student', 'parent']));

-- Ana öğretmen = yönetici.
update public.profiles set role = 'admin'
where id = '40b5f596-62ce-42f8-a84a-f66f2043339e' and coalesce(role, '') <> 'admin';
insert into public.profiles (id, full_name, role)
select '40b5f596-62ce-42f8-a84a-f66f2043339e', 'Yönetici', 'admin'
where exists (select 1 from auth.users where id = '40b5f596-62ce-42f8-a84a-f66f2043339e')
on conflict (id) do nothing;

create table if not exists public.teacher_class_access (
  teacher_id uuid not null references public.profiles(id) on delete cascade,
  class_id   text not null references public.teacher_classes(id) on delete cascade,
  granted_by uuid,
  granted_at timestamptz not null default now(),
  primary key (teacher_id, class_id)
);
create index if not exists teacher_class_access_class_idx on public.teacher_class_access (class_id);
create index if not exists class_students_student_idx on public.class_students (student_id);
create index if not exists class_students_class_idx on public.class_students (class_id);

do $$
declare t text;
begin
  foreach t in array array['lesson_materials', 'lesson_notes', 'lesson_sessions'] loop
    execute format('alter table public.%I add column if not exists class_id text', t);
    if not exists (select 1 from pg_constraint where conname = t || '_class_id_fkey') then
      execute format('alter table public.%I add constraint %I foreign key (class_id) references public.teacher_classes(id) on delete set null', t, t || '_class_id_fkey');
    end if;
    execute format('create index if not exists %I on public.%I (class_id)', t || '_class_idx', t);
  end loop;
end $$;

create table if not exists public.storage_object_scope (
  object_name text primary key,
  student_id  uuid references public.students(id) on delete cascade,
  class_id    text references public.teacher_classes(id) on delete set null
);

-------------------------------------------------------------------------------
-- 2) Yetki fonksiyonları (security definer: RLS döngüsüne girmez)
-------------------------------------------------------------------------------
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles
                 where id = auth.uid() and lower(role) = 'admin' and is_active);
$$;

create or replace function public.is_active_teacher() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles
                 where id = auth.uid() and lower(role) in ('teacher', 'admin') and is_active);
$$;

-- Eski politikalar/istemci bu adı kullanıyor; artık sabit ID değil, aktif öğretmen/yönetici rolü.
create or replace function public.is_teacher_user() returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_active_teacher();
$$;

create or replace function public.my_class_ids() returns setof text
language sql stable security definer set search_path = public as $$
  select tc.id from public.teacher_classes tc where public.is_admin()
  union
  select a.class_id from public.teacher_class_access a
  where a.teacher_id = auth.uid() and public.is_active_teacher();
$$;

create or replace function public.can_access_class(p_class_id text) returns boolean
language sql stable security definer set search_path = public as $$
  select p_class_id is not null and (
    public.is_admin()
    or (public.is_active_teacher() and exists (
          select 1 from public.teacher_class_access a
          where a.teacher_id = auth.uid() and a.class_id = p_class_id))
  );
$$;

create or replace function public.can_access_student(p_student_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select p_student_id is not null and (
    public.is_admin()
    or (public.is_active_teacher() and exists (
          select 1 from public.class_students cs
          join public.teacher_class_access a on a.class_id = cs.class_id
          where cs.student_id = p_student_id and a.teacher_id = auth.uid()))
  );
$$;

create or replace function public.is_own_student(p_student_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.students s
                 where s.id = p_student_id and (s.user_id = auth.uid() or s.auth_user_id = auth.uid()));
$$;

create or replace function public.is_guardian_of(p_student_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.student_guardians sg
                 where sg.student_id = p_student_id
                   and (sg.guardian_user_id = auth.uid() or sg.guardian_id = auth.uid()));
$$;

-- Giriş yapan öğrenci bu sınıfta mı?
create or replace function public.student_in_class(p_class_id text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.class_students cs
                 join public.students s on s.id = cs.student_id
                 where cs.class_id = p_class_id and (s.user_id = auth.uid() or s.auth_user_id = auth.uid()));
$$;

-------------------------------------------------------------------------------
-- 3) Eski politikaları kaldır
-------------------------------------------------------------------------------
do $$
declare r record;
begin
  for r in
    select tablename, policyname from pg_policies
    where schemaname = 'public' and tablename in (
      'profiles', 'students', 'class_students', 'teacher_classes', 'teacher_class_access',
      'daily_activity_logs', 'daily_activity_entries', 'homeworks', 'homework_submissions',
      'memorization_items', 'memory_records', 'student_activity_targets', 'student_target_assignments',
      'student_weekly_target_snapshots', 'weekly_goals', 'general_knowledge', 'student_guardians',
      'lesson_materials', 'lesson_notes', 'lesson_sessions', 'notifications', 'activity_settings',
      'storage_object_scope', 'teachers')
  loop
    execute format('drop policy if exists %I on public.%I', r.policyname, r.tablename);
  end loop;
end $$;

alter table public.teacher_class_access enable row level security;
alter table public.storage_object_scope enable row level security;

-------------------------------------------------------------------------------
-- 4) Yeni politikalar
-------------------------------------------------------------------------------

-- profiles: herkes yalnızca kendi satırını okur; rol/aktiflik yalnızca yönetici (veya RPC) yazar.
create policy profiles_self_select on public.profiles for select to authenticated
  using (id = auth.uid());
create policy profiles_teacher_select_students on public.profiles for select to authenticated
  using (exists (select 1 from public.students s where (s.user_id = profiles.id or s.auth_user_id = profiles.id)
                 and public.can_access_student(s.id)));
create policy profiles_admin_all on public.profiles for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- teachers (kullanılmayan eski tablo)
create policy teachers_admin_all on public.teachers for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- teacher_classes: yalnızca yetkili sınıflar görünür; oluşturma/silme yalnızca yönetici.
create policy teacher_classes_select on public.teacher_classes for select to authenticated
  using (public.can_access_class(id) or public.student_in_class(id));
create policy teacher_classes_admin_all on public.teacher_classes for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- teacher_class_access
create policy tca_self_select on public.teacher_class_access for select to authenticated
  using (teacher_id = auth.uid());
create policy tca_admin_all on public.teacher_class_access for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- class_students: öğretmen yalnızca kendi sınıflarındaki üyelikleri görür/yönetir.
-- Ekleme için öğrenciye zaten erişimi olmalı (başka sınıftan öğrenci "çekemez").
create policy class_students_teacher_select on public.class_students for select to authenticated
  using (public.can_access_class(class_id) or public.is_own_student(student_id));
create policy class_students_teacher_insert on public.class_students for insert to authenticated
  with check (public.can_access_class(class_id) and public.can_access_student(student_id));
create policy class_students_teacher_delete on public.class_students for delete to authenticated
  using (public.can_access_class(class_id));
create policy class_students_admin_all on public.class_students for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- students
create policy students_staff_select on public.students for select to authenticated
  using (public.can_access_student(id));
create policy students_staff_update on public.students for update to authenticated
  using (public.can_access_student(id)) with check (public.can_access_student(id));
-- Öğrenciyi (ve kademeli olarak tüm verisini) silmek yalnızca yöneticiye açık.
create policy students_admin_delete on public.students for delete to authenticated
  using (public.is_admin());
create policy students_admin_insert on public.students for insert to authenticated
  with check (public.is_admin());
create policy students_self_select on public.students for select to authenticated
  using (user_id = auth.uid() or auth_user_id = auth.uid() or public.is_guardian_of(id));

-- Öğrenci verisi tabloları: personel = sınıf yetkisi; öğrenci/veli = mevcut kurallar.
do $$
declare t text;
begin
  foreach t in array array[
    'daily_activity_logs', 'daily_activity_entries', 'homeworks', 'homework_submissions',
    'memorization_items', 'memory_records', 'student_activity_targets', 'student_target_assignments',
    'student_weekly_target_snapshots', 'weekly_goals', 'general_knowledge', 'student_guardians']
  loop
    execute format(
      'create policy %I on public.%I for all to authenticated using (public.can_access_student(student_id)) with check (public.can_access_student(student_id))',
      t || '_staff_all', t);
  end loop;
end $$;

-- Öğrenci kendi çetelesini yönetir.
create policy daily_activity_logs_student_all on public.daily_activity_logs for all to authenticated
  using (public.is_own_student(student_id)) with check (public.is_own_student(student_id));
create policy daily_activity_entries_student_all on public.daily_activity_entries for all to authenticated
  using (public.is_own_student(student_id)) with check (public.is_own_student(student_id));

-- Öğrenci/veli okuma.
create policy homeworks_student_select on public.homeworks for select to authenticated
  using (public.is_own_student(student_id) or public.is_guardian_of(student_id));
create policy memorization_items_student_select on public.memorization_items for select to authenticated
  using (public.is_own_student(student_id));
create policy memory_records_student_select on public.memory_records for select to authenticated
  using (public.is_own_student(student_id) or public.is_guardian_of(student_id));
create policy student_activity_targets_student_select on public.student_activity_targets for select to authenticated
  using (public.is_own_student(student_id));
create policy student_target_assignments_student_select on public.student_target_assignments for select to authenticated
  using (public.is_own_student(student_id));
create policy weekly_goals_student_select on public.weekly_goals for select to authenticated
  using (public.is_own_student(student_id) or public.is_guardian_of(student_id));
create policy general_knowledge_student_select on public.general_knowledge for select to authenticated
  using (public.is_own_student(student_id) or public.is_guardian_of(student_id));
create policy student_guardians_self_select on public.student_guardians for select to authenticated
  using (guardian_user_id = auth.uid() or guardian_id = auth.uid());

-- Ödev teslimleri: öğrenci kendi teslimini görür/ekler/günceller/siler; veli görür.
create policy homework_submissions_student_select on public.homework_submissions for select to authenticated
  using (public.is_own_student(student_id) or public.is_guardian_of(student_id));
create policy homework_submissions_student_insert on public.homework_submissions for insert to authenticated
  with check (public.is_own_student(student_id) and exists (
    select 1 from public.homeworks h where h.id = homework_id and h.student_id = homework_submissions.student_id));
create policy homework_submissions_student_update on public.homework_submissions for update to authenticated
  using (public.is_own_student(student_id)) with check (public.is_own_student(student_id));
create policy homework_submissions_student_delete on public.homework_submissions for delete to authenticated
  using (public.is_own_student(student_id));

-- Öğrenci kendi teslimine puan/durum veremez: öğretmen alanlarını koruyan tetikleyici.
-- (Öğrenci yalnızca 'submitted'/'pending' durumu yazabilir; teacher_points değişmez;
--  teacher_note yalnızca kısaltılabilir: yeniden gönderimde "düzeltme" işaretinin kaldırılması.)
create or replace function public.homework_submissions_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if public.is_active_teacher() then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.teacher_points := 0;
    new.teacher_note := null;
    if new.status not in ('submitted', 'pending') then new.status := 'submitted'; end if;
  else
    new.teacher_points := old.teacher_points;
    new.homework_id := old.homework_id;
    new.student_id := old.student_id;
    if new.status is distinct from old.status and new.status not in ('submitted', 'pending') then
      new.status := old.status;
    end if;
    if new.teacher_note is distinct from old.teacher_note
       and not (old.teacher_note is not null and new.teacher_note is not null
                and strpos(old.teacher_note, new.teacher_note) > 0) then
      new.teacher_note := old.teacher_note;
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.homework_submissions_guard() from public, anon;
drop trigger if exists homework_submissions_guard on public.homework_submissions;
create trigger homework_submissions_guard before insert or update on public.homework_submissions
  for each row execute function public.homework_submissions_guard();

-- Haftalık hedef anlık kaydı: öğrenci okur ve yalnızca bu haftaya ekler (20261204 kuralı).
create policy snapshots_student_select on public.student_weekly_target_snapshots for select to authenticated
  using (public.is_own_student(student_id));
create policy snapshots_student_insert_current_week on public.student_weekly_target_snapshots for insert to authenticated
  with check (public.is_own_student(student_id) and week_start between (current_date - 8) and (current_date + 1));

-- Ders materyali / notu / oturumu: sınıfa bağlı. class_id NULL = yalnızca yönetici.
do $$
declare t text;
begin
  foreach t in array array['lesson_materials', 'lesson_notes', 'lesson_sessions'] loop
    execute format(
      'create policy %I on public.%I for all to authenticated using (public.can_access_class(class_id)) with check (public.can_access_class(class_id))',
      t || '_staff_all', t);
    execute format(
      'create policy %I on public.%I for all to authenticated using (public.is_admin()) with check (public.is_admin())',
      t || '_admin_all', t);
    execute format(
      'create policy %I on public.%I for select to authenticated using (class_id is not null and public.student_in_class(class_id))',
      t || '_student_select', t);
  end loop;
end $$;

-- activity_settings: herkes okur, yalnızca yönetici değiştirir (tüm sınıfların puanlamasını etkiler).
create policy activity_settings_read on public.activity_settings for select to authenticated using (true);
create policy activity_settings_admin_write on public.activity_settings for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- notifications (eski tablo; yalnızca tetikleyiciler yazar, istemci okumaz)
create policy notifications_admin_all on public.notifications for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- storage_object_scope: yalnızca yönetici doğrudan görür (storage politikası fonksiyonla okur).
create policy storage_object_scope_admin_all on public.storage_object_scope for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-------------------------------------------------------------------------------
-- 5) RPC'ler
-------------------------------------------------------------------------------
create or replace function public.teacher_reset_student_password(target_student_id uuid, new_password text)
returns void language plpgsql security definer set search_path = public, auth, extensions as $$
declare target_uid uuid;
begin
  if not public.can_access_student(target_student_id) then
    raise exception 'Bu öğrenci için yetkiniz yok.' using errcode = '42501';
  end if;
  if new_password is null or length(new_password) < 6 then
    raise exception 'Şifre en az 6 karakter olmalıdır.';
  end if;
  select coalesce(user_id, auth_user_id) into target_uid from public.students where id = target_student_id;
  if target_uid is null then
    raise exception 'Öğrenci kullanıcı hesabı bulunamadı.';
  end if;
  update auth.users set encrypted_password = crypt(new_password, gen_salt('bf')), updated_at = now()
  where id = target_uid;
end;
$$;

create or replace function public.teacher_delete_student(p_student_id uuid)
returns void language plpgsql security definer set search_path = public, auth as $$
declare v_user_id uuid;
begin
  if not public.is_admin() then
    raise exception 'Öğrenci hesabını tamamen silmek yalnızca yöneticiye açıktır.' using errcode = '42501';
  end if;
  select coalesce(user_id, auth_user_id) into v_user_id from public.students where id = p_student_id;
  delete from public.homework_submissions where student_id = p_student_id;
  delete from public.homeworks where student_id = p_student_id;
  delete from public.daily_activity_logs where student_id = p_student_id;
  delete from public.student_activity_targets where student_id = p_student_id;
  delete from public.student_target_assignments where student_id = p_student_id;
  delete from public.memory_records where student_id = p_student_id;
  delete from public.memorization_items where student_id = p_student_id;
  delete from public.class_students where student_id = p_student_id;
  delete from public.students where id = p_student_id;
  if v_user_id is not null then
    delete from public.profiles where id = v_user_id;
    delete from auth.users where id = v_user_id;
  end if;
end;
$$;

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
  end if;
  return 'Seçilen kayıtlar sıfırlandı.';
end;
$$;

-- Bildirimler: yalnızca yönetici + öğrencinin sınıflarına yetkili aktif öğretmenler.
create or replace function public.gt_notify_teachers(p_actor uuid, p_type text, p_title text, p_message text, p_table text, p_id text)
returns void language plpgsql security definer set search_path = public as $$
declare v_student uuid;
begin
  begin
    if p_table = 'daily_activity_logs' then
      select student_id into v_student from public.daily_activity_logs where id::text = p_id;
    elsif p_table = 'homework_submissions' then
      select student_id into v_student from public.homework_submissions where id::text = p_id;
    elsif p_table = 'homeworks' then
      select student_id into v_student from public.homeworks where id::text = p_id;
    end if;
  exception when others then v_student := null;
  end;
  -- Silinen satır artık yok: aktör öğrenciyse öğrenciyi aktörden bul.
  if v_student is null and p_actor is not null then
    select id into v_student from public.students where user_id = p_actor or auth_user_id = p_actor limit 1;
  end if;

  insert into public.app_notifications (recipient_id, actor_id, event_type, title, message, entity_table, entity_id)
  select distinct p.id, p_actor, p_type, p_title, p_message, p_table, p_id
  from public.profiles p
  where p.is_active and p.id is not null and (
    lower(p.role) = 'admin'
    or (lower(p.role) = 'teacher' and v_student is not null and exists (
          select 1 from public.class_students cs
          join public.teacher_class_access a on a.class_id = cs.class_id
          where cs.student_id = v_student and a.teacher_id = p.id))
  );
end;
$$;

-- Yönetici: öğretmenin sınıflarını atomik olarak değiştirir.
create or replace function public.admin_set_teacher_classes(p_teacher uuid, p_class_ids text[])
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'Yalnızca yönetici sınıf yetkisi atayabilir.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles where id = p_teacher and lower(role) = 'teacher') then
    raise exception 'Öğretmen bulunamadı.';
  end if;
  delete from public.teacher_class_access
  where teacher_id = p_teacher and not (class_id = any(coalesce(p_class_ids, '{}')));
  insert into public.teacher_class_access (teacher_id, class_id, granted_by)
  select p_teacher, c.id, auth.uid() from public.teacher_classes c
  where c.id = any(coalesce(p_class_ids, '{}'))
  on conflict do nothing;
end;
$$;

-- Yönetici: öğretmen erişimini aç/kapat. Kapatınca sınıf yetkileri de kaldırılır.
create or replace function public.admin_set_teacher_active(p_teacher uuid, p_active boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'Yalnızca yönetici öğretmen erişimini değiştirebilir.' using errcode = '42501';
  end if;
  if p_teacher = auth.uid() then
    raise exception 'Yönetici kendi erişimini kapatamaz.';
  end if;
  update public.profiles set is_active = p_active where id = p_teacher and lower(role) = 'teacher';
  if not found then raise exception 'Öğretmen bulunamadı.'; end if;
  if not p_active then
    delete from public.teacher_class_access where teacher_id = p_teacher;
  end if;
end;
$$;

-- Yönetici: yeni öğretmen profili (hesap istemcide signUp ile açılır).
create or replace function public.admin_upsert_teacher_profile(p_id uuid, p_full_name text)
returns void language plpgsql security definer set search_path = public, auth as $$
begin
  if not public.is_admin() then
    raise exception 'Yalnızca yönetici öğretmen ekleyebilir.' using errcode = '42501';
  end if;
  if not exists (select 1 from auth.users where id = p_id) then
    raise exception 'Kullanıcı hesabı bulunamadı.';
  end if;
  if exists (select 1 from public.students where user_id = p_id or auth_user_id = p_id)
     and not exists (select 1 from public.profiles where id = p_id and lower(role) = 'teacher') then
    -- signUp tetikleyicisi yanlışlıkla öğrenci satırı açtıysa ve hesabın verisi yoksa temizle.
    delete from public.students s
    where (s.user_id = p_id or s.auth_user_id = p_id)
      and not exists (select 1 from public.class_students where student_id = s.id)
      and not exists (select 1 from public.homeworks where student_id = s.id)
      and not exists (select 1 from public.daily_activity_logs where student_id = s.id);
  end if;
  insert into public.profiles (id, full_name, role, is_active)
  values (p_id, p_full_name, 'teacher', true)
  on conflict (id) do update set full_name = excluded.full_name, role = 'teacher', is_active = true
  where coalesce(public.profiles.role, '') <> 'admin';
end;
$$;

-- Yönetici: öğretmen listesi (e-posta auth.users'tan).
create or replace function public.admin_list_teachers()
returns table (id uuid, full_name text, email text, role text, is_active boolean, class_ids text[])
language sql stable security definer set search_path = public, auth as $$
  select p.id, p.full_name, u.email::text, p.role, p.is_active,
         coalesce(array_agg(a.class_id order by a.class_id) filter (where a.class_id is not null), '{}')
  from public.profiles p
  left join auth.users u on u.id = p.id
  left join public.teacher_class_access a on a.teacher_id = p.id
  where public.is_admin() and lower(p.role) in ('teacher', 'admin')
  group by p.id, p.full_name, u.email, p.role, p.is_active
  order by (lower(p.role) = 'admin') desc, p.full_name;
$$;

-- Öğretmen/yönetici: yeni öğrenci kaydı (profil + öğrenci + sınıf üyeliği tek işlemde).
-- Öğretmen en az bir yetkili sınıf seçmek zorundadır; yönetici sınıfsız da ekleyebilir.
-- Not: class_students'ta UNIQUE (student_id) vardır (öğrenci tek sınıftadır); istemci tek sınıf gönderir.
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
  if cardinality(v_classes) > 1 then
    raise exception 'Bir öğrenci yalnızca bir sınıfa kayıtlı olabilir.';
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
  select unnest(v_classes), v_sid
  on conflict do nothing;
  return v_sid;
end;
$$;

-- Yönetici: sınıfsız eski materyal/not/oturumu bir sınıfa atar.
create or replace function public.admin_set_class_id(p_table text, p_id uuid, p_class_id text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'Yalnızca yönetici içerik sınıfını değiştirebilir.' using errcode = '42501';
  end if;
  if p_table not in ('lesson_materials', 'lesson_notes', 'lesson_sessions') then
    raise exception 'Geçersiz tablo.';
  end if;
  execute format('update public.%I set class_id = $1 where id = $2', p_table) using p_class_id, p_id;
  if p_table in ('lesson_materials', 'lesson_notes') then
    execute format(
      'insert into public.storage_object_scope (object_name, class_id)
       select file_path, $1 from public.%I where id = $2 and coalesce(file_path, '''') <> ''''
       on conflict (object_name) do update set class_id = excluded.class_id', p_table)
    using p_class_id, p_id;
  end if;
end;
$$;

-- Öğrenciyi sınıflar arasında taşı (tek adımda). Öğretmen yalnızca kendi erişebildiği bir
-- öğrenciyi kendi sınıflarından birine taşıyabilir; başka sınıftan öğrenci çekemez.
create or replace function public.teacher_move_student_class(p_student_id uuid, p_class_id text)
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
  delete from public.class_students where student_id = p_student_id and class_id <> p_class_id;
  insert into public.class_students (class_id, student_id) values (p_class_id, p_student_id)
  on conflict do nothing;
end;
$$;

-- class_students'ta UNIQUE (class_id, student_id) yoksa ekle (istemci upsert onConflict kullanıyor).
do $$
begin
  if not exists (
    select 1 from pg_constraint c join pg_class t on t.oid = c.conrelid
    where t.relname = 'class_students' and c.contype in ('u', 'p')
      and (select array_agg(attname order by attname) from pg_attribute
           where attrelid = t.oid and attnum = any(c.conkey)) = array['class_id', 'student_id']::name[]
  ) then
    delete from public.class_students a using public.class_students b
    where a.id > b.id and a.class_id = b.class_id and a.student_id = b.student_id;
    alter table public.class_students add constraint class_students_class_student_uniq unique (class_id, student_id);
  end if;
end $$;

-- Fonksiyon yetkileri: anon çağıramaz.
do $$
declare f text;
begin
  foreach f in array array[
    'is_admin()', 'is_active_teacher()', 'is_teacher_user()', 'my_class_ids()', 'can_access_class(text)',
    'can_access_student(uuid)', 'is_own_student(uuid)', 'is_guardian_of(uuid)', 'student_in_class(text)',
    'teacher_reset_student_password(uuid,text)', 'teacher_delete_student(uuid)',
    'reset_student_tracking(boolean,boolean,boolean,boolean)',
    'gt_notify_teachers(uuid,text,text,text,text,text)', 'admin_set_teacher_classes(uuid,text[])',
    'admin_set_teacher_active(uuid,boolean)', 'admin_upsert_teacher_profile(uuid,text)', 'admin_list_teachers()',
    'teacher_register_student(uuid,text,integer,text,text[])', 'admin_set_class_id(text,uuid,text)',
    'teacher_move_student_class(uuid,text)']
  loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
revoke all on function public.gt_notify_teachers(uuid,text,text,text,text,text) from authenticated;

-------------------------------------------------------------------------------
-- 6) Storage
-------------------------------------------------------------------------------
update storage.buckets set public = false where id = 'ogrenci-dosyalari';

-- Eski dosyaları öğrenci / sınıfa eşle. Yol metinlerde (ek etiketleri) gömülü olabilir.
insert into public.storage_object_scope (object_name, student_id)
select distinct on (o.name) o.name, x.student_id
from storage.objects o
join lateral (
  select h.student_id from public.homeworks h
  where strpos(concat_ws(' ', h.file_path, h.teacher_audio, h.student_audio, h.description, h.teacher_note), o.name) > 0
  union all
  select s.student_id from public.homework_submissions s
  where strpos(concat_ws(' ', s.file_path, s.answer_text, s.teacher_note), o.name) > 0
) x on x.student_id is not null
where o.bucket_id = 'ogrenci-dosyalari'
order by o.name
on conflict (object_name) do nothing;

-- Aynı ödev dosyası birden çok öğrenciye verilmiş olabilir: eşlemeyi öğrenci başına değil,
-- "bu dosyaya bağlı herhangi bir öğrenciye erişim" olarak kontrol eden fonksiyon aşağıda.

-- Klasör adı öğrenci kimliği olan eski dosyalar (ör. "<uuid>/…", "ogrenci-<uuid>/…", "teslimler/<uuid>/…").
insert into public.storage_object_scope (object_name, student_id)
select o.name, s.id from storage.objects o
join public.students s on o.name ~ ('(^|/|ogrenci-)' || s.id::text || '/')
where o.bucket_id = 'ogrenci-dosyalari'
on conflict (object_name) do nothing;

create or replace function public.storage_can_read(p_name text) returns boolean
language plpgsql stable security definer set search_path = public, storage as $$
declare
  v_parts text[] := string_to_array(p_name, '/');
  v_uuid uuid;
begin
  if public.is_admin() then return true; end if;

  -- Yeni yol kuralı: s/<student_id>/… ve c/<class_id>/…
  if v_parts[1] = 's' and array_length(v_parts, 1) >= 3 then
    begin v_uuid := v_parts[2]::uuid; exception when others then v_uuid := null; end;
    if v_uuid is not null and (public.can_access_student(v_uuid) or public.is_own_student(v_uuid)
                               or public.is_guardian_of(v_uuid)) then
      return true;
    end if;
  end if;
  if v_parts[1] = 'c' and array_length(v_parts, 1) >= 3 then
    if public.can_access_class(v_parts[2]) or public.student_in_class(v_parts[2]) then
      return true;
    end if;
  end if;

  -- Dosyayı kullanan kayıt üzerinden erişim (ör. başka sınıfa da gönderilmiş ödev dosyası, eski dosyalar).
  return exists (
    select 1 from public.storage_object_scope m
    where m.object_name = p_name and (
      (m.student_id is not null and (public.can_access_student(m.student_id) or public.is_own_student(m.student_id)
                                     or public.is_guardian_of(m.student_id)))
      or (m.class_id is not null and (public.can_access_class(m.class_id) or public.student_in_class(m.class_id)))))
  or exists (
    select 1 from public.homeworks h
    where strpos(concat_ws(' ', h.file_path, h.teacher_audio, h.student_audio, h.description, h.teacher_note), p_name) > 0
      and (public.can_access_student(h.student_id) or public.is_own_student(h.student_id)))
  or exists (
    select 1 from public.homework_submissions s
    where strpos(concat_ws(' ', s.file_path, s.answer_text, s.teacher_note), p_name) > 0
      and (public.can_access_student(s.student_id) or public.is_own_student(s.student_id)))
  or exists (
    select 1 from public.lesson_materials m where strpos(concat_ws(' ', m.file_path, m.description), p_name) > 0
      and (public.can_access_class(m.class_id) or public.student_in_class(m.class_id)))
  or exists (
    select 1 from public.lesson_notes n where n.file_path = p_name
      and (public.can_access_class(n.class_id) or public.student_in_class(n.class_id)));
end;
$$;

create or replace function public.storage_can_write(p_name text) returns boolean
language plpgsql stable security definer set search_path = public, storage as $$
declare
  v_parts text[] := string_to_array(p_name, '/');
  v_uuid uuid;
begin
  if public.is_admin() then return true; end if;
  if v_parts[1] = 's' and array_length(v_parts, 1) >= 3 then
    begin v_uuid := v_parts[2]::uuid; exception when others then return false; end;
    return public.can_access_student(v_uuid) or public.is_own_student(v_uuid);
  end if;
  if v_parts[1] = 'c' and array_length(v_parts, 1) >= 3 then
    return public.can_access_class(v_parts[2]);
  end if;
  return false; -- yeni yüklemeler yalnızca s/ veya c/ altına
end;
$$;

revoke all on function public.storage_can_read(text) from public, anon;
revoke all on function public.storage_can_write(text) from public, anon;
grant execute on function public.storage_can_read(text) to authenticated;
grant execute on function public.storage_can_write(text) to authenticated;

do $$
declare r record;
begin
  for r in select policyname from pg_policies where schemaname = 'storage' and tablename = 'objects'
           and (coalesce(qual, '') ilike '%ogrenci-dosyalari%' or coalesce(with_check, '') ilike '%ogrenci-dosyalari%')
  loop
    execute format('drop policy if exists %I on storage.objects', r.policyname);
  end loop;
end $$;

create policy ogrenci_dosyalari_read on storage.objects for select to authenticated
  using (bucket_id = 'ogrenci-dosyalari' and (owner_id = auth.uid()::text or public.storage_can_read(name)));
create policy ogrenci_dosyalari_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'ogrenci-dosyalari' and public.storage_can_write(name));
create policy ogrenci_dosyalari_update on storage.objects for update to authenticated
  using (bucket_id = 'ogrenci-dosyalari' and (public.is_admin() or (owner_id = auth.uid()::text and public.storage_can_write(name))))
  with check (bucket_id = 'ogrenci-dosyalari' and public.storage_can_write(name));
create policy ogrenci_dosyalari_delete on storage.objects for delete to authenticated
  using (bucket_id = 'ogrenci-dosyalari' and (public.is_admin() or owner_id = auth.uid()::text
         or (public.is_active_teacher() and public.storage_can_read(name))));

commit;

notify pgrst, 'reload schema';
