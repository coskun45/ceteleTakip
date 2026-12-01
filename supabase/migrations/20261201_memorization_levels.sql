-- Ezber çizelgesi: uygulamanın kaydettiği Arapça / Türkçe seviye ve tarih sütunları.
-- Canlı tabloda sadece eski sütunlar (solidity, last_read_date) vardı; uygulama arabic_level vb.
-- gönderdiği için her ezber kaydı sunucuda başarısız oluyor ve sadece cihazda (localStorage) kalıyordu.
-- Güvenle tekrar çalıştırılabilir (if not exists / sadece boş alanları doldurur).

begin;

alter table public.memorization_items
  add column if not exists arabic_level      numeric(2,1) not null default 0,
  add column if not exists arabic_last_date  date,
  add column if not exists turkish_level     numeric(2,1) not null default 0,
  add column if not exists turkish_last_date date;

-- Eski kayıtlar: Arapça seviyesi ve tarihi eski sütunlardan gelir (uygulamadaki normalizeMemItem ile aynı kural).
update public.memorization_items
set arabic_level     = least(5, greatest(0, coalesce(solidity, 0))),
    arabic_last_date = coalesce(arabic_last_date, last_read_date)
where arabic_level = 0 and coalesce(solidity, 0) > 0
   or (arabic_last_date is null and last_read_date is not null);

-- Seviye her yerde 0–5 arasıdır (uygulamadaki clampMemLevel ile aynı kural).
alter table public.memorization_items
  drop constraint if exists memorization_items_arabic_level_range,
  add constraint memorization_items_arabic_level_range check (arabic_level between 0 and 5),
  drop constraint if exists memorization_items_turkish_level_range,
  add constraint memorization_items_turkish_level_range check (turkish_level between 0 and 5);

commit;

-- PostgREST yeni sütunları hemen görsün.
notify pgrst, 'reload schema';
