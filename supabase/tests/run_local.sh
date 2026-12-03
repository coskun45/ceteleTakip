#!/usr/bin/env bash
# Sınıf bazlı yetkilendirme RLS testlerini yerel Docker'da (supabase/postgres) çalıştırır.
# Canlı veritabanına dokunmaz. Kullanım: bash supabase/tests/run_local.sh
set -euo pipefail
cd "$(dirname "$0")/../.."

IMAGE="supabase/postgres:17.6.1.063"
NAME="gelisim-rls-test"

docker rm -f "$NAME" >/dev/null 2>&1 || true
docker run -d --name "$NAME" -e POSTGRES_PASSWORD=postgres "$IMAGE" >/dev/null
trap 'docker rm -f "$NAME" >/dev/null 2>&1 || true' EXIT

for _ in $(seq 1 60); do
  docker exec -e PGPASSWORD=postgres "$NAME" psql -h localhost -U supabase_admin -d postgres -c 'select 1' >/dev/null 2>&1 && break
  sleep 2
done

run() {
  echo "==> $1"
  docker exec -i -e PGPASSWORD=postgres "$NAME" \
    psql -h localhost -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -q -X < "$1"
}

run supabase/tests/00_local_bootstrap.sql
run supabase/baseline/20261129_live_schema_baseline.sql
run supabase/tests/02_seed_pre_migration.sql
run supabase/migrations/20261205_class_based_access.sql
echo "==> migration ikinci kez (tekrar çalıştırılabilirlik)"
run supabase/migrations/20261205_class_based_access.sql
run supabase/tests/class_access_rls.sql
run supabase/migrations/20261206_homework_reviews.sql
run supabase/migrations/20261207_app_branding.sql
echo "==> yeni migration'lar ikinci kez (tekrar çalıştırılabilirlik)"
run supabase/migrations/20261206_homework_reviews.sql
run supabase/migrations/20261207_app_branding.sql
run supabase/tests/reviews_branding_rls.sql
run supabase/migrations/20261208_class_students_multi_class.sql
echo "==> 20261208 ikinci kez (tekrar çalıştırılabilirlik)"
run supabase/migrations/20261208_class_students_multi_class.sql
run supabase/tests/class_students_multi_rls.sql
run supabase/migrations/20261209_weekly_homework_tracking.sql
echo "==> 20261209 ikinci kez (tekrar çalıştırılabilirlik)"
run supabase/migrations/20261209_weekly_homework_tracking.sql
run supabase/tests/weekly_homework_rls.sql
echo "TÜM RLS TESTLERİ GEÇTİ"
