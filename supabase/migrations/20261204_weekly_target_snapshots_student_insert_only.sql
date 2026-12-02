-- Haftalık hedef anlık kaydı: öğrenci yetkisini daralt.
-- 20261203 migration'ındaki "snapshots_student_own" kuralı öğrenciye kendi satırları üzerinde HER işlemi
-- (güncelleme / silme dahil) veriyordu; öğrenci API üzerinden geçmiş hedeflerini değiştirip eski haftaların
-- başarı yüzdesini yükseltebilirdi. Uygulama öğrenci adına yalnızca "bu hafta için kayıt yoksa ekle"
-- (INSERT ... ON CONFLICT DO NOTHING) yapar; bu yüzden öğrenciye sadece okuma ve bu haftaya ekleme verilir.
-- Öğretmen kuralı değişmez. Kayıt silmez. Güvenle tekrar çalıştırılabilir.

begin;

drop policy if exists "snapshots_student_own" on public.student_weekly_target_snapshots;

drop policy if exists "snapshots_student_select" on public.student_weekly_target_snapshots;
create policy "snapshots_student_select" on public.student_weekly_target_snapshots
  for select
  using (exists (select 1 from public.students s where s.id = student_id and s.user_id = auth.uid()));

-- Yalnızca içinde bulunulan haftaya ekleme (saat dilimi farkları için ± birkaç gün pay bırakılır).
drop policy if exists "snapshots_student_insert_current_week" on public.student_weekly_target_snapshots;
create policy "snapshots_student_insert_current_week" on public.student_weekly_target_snapshots
  for insert
  with check (
    exists (select 1 from public.students s where s.id = student_id and s.user_id = auth.uid())
    and week_start between (current_date - 8) and (current_date + 1)
  );

commit;

notify pgrst, 'reload schema';
