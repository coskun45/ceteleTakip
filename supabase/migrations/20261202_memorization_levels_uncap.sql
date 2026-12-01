-- Ezber seviyeleri: 5'ten büyük değerler (ör. tekrar sayısı) kesilmeden saklanabilsin.
-- 20261201_memorization_levels.sql seviyeleri 0–5 arasına sınırlıyordu ve sütun tipi numeric(2,1)
-- (en fazla 9,9) idi. Uygulama artık sadece negatifleri 0'a çeker, üst sınır koymaz.
-- Güvenle tekrar çalıştırılabilir.

begin;

alter table public.memorization_items
  drop constraint if exists memorization_items_arabic_level_range,
  drop constraint if exists memorization_items_turkish_level_range;

alter table public.memorization_items
  alter column arabic_level  type numeric(5,1),
  alter column turkish_level type numeric(5,1);

alter table public.memorization_items
  add constraint memorization_items_arabic_level_range check (arabic_level >= 0),
  add constraint memorization_items_turkish_level_range check (turkish_level >= 0);

commit;

notify pgrst, 'reload schema';
