-- Gelişim Takip: rol tamamlama + "düzeltme istendi" durumu
-- Supabase SQL Editor'da BİR KEZ, yeni index.html yayına alınmadan ÖNCE çalıştırın.

-- 1) Mevcut öğretmenlere rol yaz.
--    Eski sürüm "profiles.role boş VE students tablosunda kaydı yok" olan hesabı öğretmen sayıyordu.
--    Yeni sürüm yalnızca role IN ('teacher','admin') kabul ettiği için bu hesaplara rol yazılmazsa
--    giriş yapamazlar. Önce aşağıdaki SELECT ile listeyi kontrol edin; öğretmen olmayan bir hesap
--    varsa INSERT'ten önce WHERE koşuluna ekleyip hariç tutun.

-- Kontrol (yalnızca okur):
select u.id, u.email, p.role
from auth.users u
left join public.profiles p on p.id = u.id
where (p.role is null or p.role = '')
  and not exists (select 1 from public.students s where s.user_id = u.id);

-- Rol yazma:
insert into public.profiles (id, role)
select u.id, 'teacher'
from auth.users u
left join public.profiles p on p.id = u.id
where (p.role is null or p.role = '')
  and not exists (select 1 from public.students s where s.user_id = u.id)
on conflict (id) do update
  set role = 'teacher'
  where public.profiles.role is null or public.profiles.role = '';

-- 2) homework_submissions.status için 'revision_requested' değerine izin ver.
--    Uygulama bu değeri yazamazsa düzeltme isteğini teacher_note başındaki "[[DUZELTME]] "
--    işaretiyle taşır (o da çalışır). Bu adım durumu doğrudan DB'de tutmayı sağlar.
--    Tablodaki status CHECK kısıtının adını bulup kaldırır ve genişletilmiş haliyle yeniden ekler.
do $$
declare
  c record;
begin
  for c in
    select con.conname
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    join pg_namespace nsp on nsp.oid = rel.relnamespace
    where nsp.nspname = 'public'
      and rel.relname = 'homework_submissions'
      and con.contype = 'c'
      and pg_get_constraintdef(con.oid) ilike '%status%'
  loop
    execute format('alter table public.homework_submissions drop constraint %I', c.conname);
  end loop;
end $$;

alter table public.homework_submissions
  add constraint homework_submissions_status_check
  check (status is null or status in ('submitted', 'reviewed', 'completed', 'revision_requested', 'needs_revision'))
  not valid; -- mevcut satırlar yeniden denetlenmez; yalnızca yeni yazımlar kontrol edilir
