-- Uygulama simgesi: merkezi ayar (tüm kullanıcılar için), yalnızca yönetici değiştirir.
--
-- Ne yapar:
--   * app_branding (tek satır, id = 1): etkin simge dosyalarının yolları ve sürüm numarası.
--     icon_paths NULL = varsayılan simge (repodaki icon-192.png / icon-512.png / apple-touch-icon.png).
--     Herkes okuyabilir (giriş ekranı ve manifest Edge Function'ı oturum açmadan okur).
--   * admin_set_app_icon RPC'si: yalnızca yönetici; sürümü artırır, yolları doğrular.
--   * 'app-assets' public bucket'ı: yalnızca simge PNG'leri (en fazla 2 MB). Ana ekran simgesi,
--     manifest ve favicon herkese açık olmak zorundadır; öğrenci dosyaları bu bucket'a konmaz.
--     Yazma/silme yalnızca yönetici. Her sürüm yeni klasöre yazılır: icons/<zaman damgası>/icon-512.png
--     (yeni URL = tarayıcı/cihaz önbelleği eski simgeyi göstermez).
--
-- Kayıt silmez. Güvenle tekrar çalıştırılabilir. 20261205_class_based_access.sql'den SONRA çalışır.
-- Yeni index.html + supabase/functions/app-manifest + Netlify _redirects ile birlikte yayına alınmalıdır.

begin;

create table if not exists public.app_branding (
  id           smallint primary key default 1 check (id = 1),
  icon_version integer not null default 0,
  icon_paths   jsonb,
  bg_color     text,
  updated_at   timestamptz not null default now(),
  updated_by   uuid
);
insert into public.app_branding (id) values (1) on conflict (id) do nothing;

alter table public.app_branding enable row level security;
revoke all on public.app_branding from anon, authenticated;
grant select on public.app_branding to anon, authenticated;

do $$
declare r record;
begin
  for r in select policyname from pg_policies where schemaname = 'public' and tablename = 'app_branding' loop
    execute format('drop policy if exists %I on public.app_branding', r.policyname);
  end loop;
end $$;
create policy app_branding_read on public.app_branding for select to anon, authenticated using (true);

create or replace function public.admin_set_app_icon(p_icon_paths jsonb, p_bg_color text default null)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_key  text;
  v_path text;
  v_version integer;
begin
  if not public.is_admin() then
    raise exception 'Uygulama simgesini yalnızca yönetici değiştirebilir.' using errcode = '42501';
  end if;
  if p_icon_paths is not null then
    if jsonb_typeof(p_icon_paths) <> 'object' then
      raise exception 'Geçersiz simge listesi.';
    end if;
    foreach v_key in array array['512', '192', '180', '32', 'maskable512'] loop
      v_path := p_icon_paths ->> v_key;
      if v_path is null or v_path !~ '^icons/[A-Za-z0-9_-]+/[A-Za-z0-9_.-]+\.png$' then
        raise exception 'Simge dosyası eksik veya geçersiz: %', v_key;
      end if;
    end loop;
  end if;
  if p_bg_color is not null and p_bg_color !~ '^#[0-9A-Fa-f]{6}$' then
    raise exception 'Geçersiz renk.';
  end if;

  insert into public.app_branding (id) values (1) on conflict (id) do nothing;
  update public.app_branding
     set icon_version = icon_version + 1,
         icon_paths = p_icon_paths,
         bg_color = p_bg_color,
         updated_at = now(),
         updated_by = auth.uid()
   where id = 1
  returning icon_version into v_version;
  return v_version;
end;
$$;
revoke all on function public.admin_set_app_icon(jsonb, text) from public, anon;
grant execute on function public.admin_set_app_icon(jsonb, text) to authenticated;

-- Storage: simge bucket'ı.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('app-assets', 'app-assets', true, 2 * 1024 * 1024, array['image/png'])
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists app_assets_read on storage.objects;
drop policy if exists app_assets_admin_insert on storage.objects;
drop policy if exists app_assets_admin_update on storage.objects;
drop policy if exists app_assets_admin_delete on storage.objects;
create policy app_assets_read on storage.objects for select to anon, authenticated
  using (bucket_id = 'app-assets');
create policy app_assets_admin_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'app-assets' and public.is_admin() and name like 'icons/%');
create policy app_assets_admin_update on storage.objects for update to authenticated
  using (bucket_id = 'app-assets' and public.is_admin())
  with check (bucket_id = 'app-assets' and public.is_admin() and name like 'icons/%');
create policy app_assets_admin_delete on storage.objects for delete to authenticated
  using (bucket_id = 'app-assets' and public.is_admin());

commit;

notify pgrst, 'reload schema';
