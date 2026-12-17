-- =============================================================================
-- PhysioResearch — Fase 6 Módulo C: Panel de Validación Clínica Humana
-- =============================================================================

create table if not exists public.clinical_validation_reviews (
  id uuid primary key default gen_random_uuid(),
  case_id text not null,
  benchmark_version text not null default 'phase6',
  original_question text not null,
  review_status text not null default 'pending' check (
    review_status in ('pending', 'approved', 'needs_corrections')
  ),
  rubric_dimensions jsonb not null default '[]'::jsonb,
  error_tags jsonb not null default '[]'::jsonb,
  reviewer_notes text not null default '',
  reviewer_id uuid not null references auth.users(id) on delete cascade,
  reviewer_email text,
  revision_history jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (case_id, benchmark_version, reviewer_id)
);

create index if not exists idx_clinical_validation_reviews_reviewer_updated
  on public.clinical_validation_reviews (reviewer_id, updated_at desc);

create index if not exists idx_clinical_validation_reviews_case_version
  on public.clinical_validation_reviews (case_id, benchmark_version);

drop trigger if exists trg_clinical_validation_reviews_updated_at on public.clinical_validation_reviews;
create trigger trg_clinical_validation_reviews_updated_at
  before update on public.clinical_validation_reviews
  for each row execute function public.set_updated_at();

alter table public.clinical_validation_reviews enable row level security;

drop policy if exists "clinical_validation_reviews_select_own" on public.clinical_validation_reviews;
create policy "clinical_validation_reviews_select_own"
  on public.clinical_validation_reviews for select
  to authenticated
  using ((select auth.uid()) = reviewer_id);

drop policy if exists "clinical_validation_reviews_insert_own" on public.clinical_validation_reviews;
create policy "clinical_validation_reviews_insert_own"
  on public.clinical_validation_reviews for insert
  to authenticated
  with check ((select auth.uid()) = reviewer_id);

drop policy if exists "clinical_validation_reviews_update_own" on public.clinical_validation_reviews;
create policy "clinical_validation_reviews_update_own"
  on public.clinical_validation_reviews for update
  to authenticated
  using ((select auth.uid()) = reviewer_id)
  with check ((select auth.uid()) = reviewer_id);

drop policy if exists "clinical_validation_reviews_delete_own" on public.clinical_validation_reviews;
create policy "clinical_validation_reviews_delete_own"
  on public.clinical_validation_reviews for delete
  to authenticated
  using ((select auth.uid()) = reviewer_id);

grant select, insert, update, delete on public.clinical_validation_reviews to authenticated;
