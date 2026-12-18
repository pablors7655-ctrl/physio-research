-- =============================================================================
-- PhysioResearch — Beta Cerrada (48h): Telemetría técnica, Filtro OpenAlex,
-- Feedback opcional y RLS estricto
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Eventos técnicos de búsqueda y síntesis (`beta_telemetry_events`)
--    Sin correos, sin nombres, sin tokens, sin abstracts ni textos completos.
-- -----------------------------------------------------------------------------
create table if not exists public.beta_telemetry_events (
  id uuid primary key default gen_random_uuid(),
  event_type text not null check (event_type in ('search', 'synthesis')),
  search_id uuid,
  correlation_id text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  internal_user_id text not null,
  actor_role text not null check (actor_role in ('owner', 'participant')),
  app_version text,
  status text not null check (status in ('success', 'partial_error', 'error')),
  http_status integer not null,
  error_code text,
  error_message text,
  duration_ms integer not null check (duration_ms >= 0),

  -- Campos técnicos de /api/search (consulta minimizada sin PII)
  query_redacted text,
  query_hash text,
  query_length integer check (query_length is null or query_length >= 0),
  filters_applied jsonb,
  query_builder_mode text,
  translation_status text,
  repair_applied boolean,
  sources_summary jsonb,
  raw_total integer check (raw_total is null or raw_total >= 0),
  deduplicated_total integer check (deduplicated_total is null or deduplicated_total >= 0),
  duplicates_removed integer check (duplicates_removed is null or duplicates_removed >= 0),
  final_studies_count integer check (final_studies_count is null or final_studies_count >= 0),

  -- Campos técnicos de /api/synthesize (sin abstracts, textos ni respuestas del modelo)
  studies_used_count integer check (studies_used_count is null or studies_used_count >= 0),
  studies_excluded_metadata_only integer check (studies_excluded_metadata_only is null or studies_excluded_metadata_only >= 0),
  excluded_protocols_count integer check (excluded_protocols_count is null or excluded_protocols_count >= 0),
  abstract_only_count integer check (abstract_only_count is null or abstract_only_count >= 0),
  full_text_count integer check (full_text_count is null or full_text_count >= 0),
  full_text_audit_summary jsonb,
  claim_supporting_study_ids jsonb,
  guardrail_audit jsonb,
  synthesis_model text,

  created_at timestamptz not null default now()
);

create index if not exists idx_beta_telemetry_events_created_at
  on public.beta_telemetry_events (created_at desc);

create index if not exists idx_beta_telemetry_events_user_created
  on public.beta_telemetry_events (user_id, created_at desc);

create index if not exists idx_beta_telemetry_events_type_created
  on public.beta_telemetry_events (event_type, created_at desc);

create index if not exists idx_beta_telemetry_events_search_id
  on public.beta_telemetry_events (search_id)
  where search_id is not null;

-- -----------------------------------------------------------------------------
-- 2. Detalle de filtro OpenAlex exclusivo (`beta_openalex_filter_logs`)
-- -----------------------------------------------------------------------------
create table if not exists public.beta_openalex_filter_logs (
  id uuid primary key default gen_random_uuid(),
  telemetry_event_id uuid references public.beta_telemetry_events(id) on delete cascade,
  search_id uuid,
  correlation_id text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  internal_user_id text not null,
  pass_stage text not null check (pass_stage in ('initial', 'repair', 'merged', 'final')),
  exclusive_before_count integer not null check (exclusive_before_count >= 0),
  exclusive_kept_count integer not null check (exclusive_kept_count >= 0),
  exclusive_discarded_count integer not null check (exclusive_discarded_count >= 0),
  detected_pic_concepts jsonb not null default '[]'::jsonb,
  evaluated_studies jsonb not null default '[]'::jsonb,
  discard_reasons_summary jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_beta_openalex_filter_logs_created_at
  on public.beta_openalex_filter_logs (created_at desc);

create index if not exists idx_beta_openalex_filter_logs_user_created
  on public.beta_openalex_filter_logs (user_id, created_at desc);

create index if not exists idx_beta_openalex_filter_logs_search_id
  on public.beta_openalex_filter_logs (search_id)
  where search_id is not null;

create index if not exists idx_beta_openalex_filter_logs_telemetry_id
  on public.beta_openalex_filter_logs (telemetry_event_id)
  where telemetry_event_id is not null;

-- -----------------------------------------------------------------------------
-- 3. Feedback opcional de participantes vinculado a search_id (`beta_feedback`)
-- -----------------------------------------------------------------------------
create table if not exists public.beta_feedback (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  internal_user_id text not null,
  actor_role text not null check (actor_role in ('owner', 'participant')),
  search_id uuid not null,
  target_type text not null default 'search' check (
    target_type in ('search', 'synthesis', 'study', 'general')
  ),
  study_id text,
  pmid text,
  doi text,
  rating text check (
    rating is null or rating in ('helpful', 'partially_helpful', 'not_helpful', 'issue_reported')
  ),
  score integer check (score is null or (score >= 1 and score <= 5)),
  category text check (
    category is null or category in (
      'relevance',
      'synthesis_quality',
      'missing_evidence',
      'full_text',
      'ui_ux',
      'bug',
      'other'
    )
  ),
  comment text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_beta_feedback_updated_at on public.beta_feedback;
create trigger trg_beta_feedback_updated_at
  before update on public.beta_feedback
  for each row execute function public.set_updated_at();

create index if not exists idx_beta_feedback_created_at
  on public.beta_feedback (created_at desc);

create index if not exists idx_beta_feedback_user_created
  on public.beta_feedback (user_id, created_at desc);

create index if not exists idx_beta_feedback_search_id
  on public.beta_feedback (search_id);

-- -----------------------------------------------------------------------------
-- 4. Row Level Security (RLS) estricto y privilegios mínimos
-- -----------------------------------------------------------------------------
alter table public.beta_telemetry_events enable row level security;
alter table public.beta_openalex_filter_logs enable row level security;
alter table public.beta_feedback enable row level security;

revoke all on public.beta_telemetry_events from public, anon, authenticated;
revoke all on public.beta_openalex_filter_logs from public, anon, authenticated;
revoke all on public.beta_feedback from public, anon, authenticated;

-- Participantes solo pueden insertar eventos técnicos propios (vía servidor);
-- nunca leer analítica global ni registros de otros usuarios.
-- El propietario consulta los registros globales únicamente vía servidor autorizado (service_role).
drop policy if exists "beta_telemetry_events_insert_own" on public.beta_telemetry_events;
create policy "beta_telemetry_events_insert_own"
  on public.beta_telemetry_events for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "beta_openalex_filter_logs_insert_own" on public.beta_openalex_filter_logs;
create policy "beta_openalex_filter_logs_insert_own"
  on public.beta_openalex_filter_logs for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

-- Feedback: cada usuario solo accede/gestiona su propio feedback
drop policy if exists "beta_feedback_select_own" on public.beta_feedback;
create policy "beta_feedback_select_own"
  on public.beta_feedback for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "beta_feedback_insert_own" on public.beta_feedback;
create policy "beta_feedback_insert_own"
  on public.beta_feedback for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "beta_feedback_update_own" on public.beta_feedback;
create policy "beta_feedback_update_own"
  on public.beta_feedback for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "beta_feedback_delete_own" on public.beta_feedback;
create policy "beta_feedback_delete_own"
  on public.beta_feedback for delete
  to authenticated
  using ((select auth.uid()) = user_id);

grant insert on public.beta_telemetry_events to authenticated;
grant insert on public.beta_openalex_filter_logs to authenticated;
grant select, insert, update, delete on public.beta_feedback to authenticated;

-- -----------------------------------------------------------------------------
-- 5. Función de limpieza controlada de registros de beta (solo service_role)
-- -----------------------------------------------------------------------------
create or replace function public.purge_beta_telemetry_data(
  p_scope text default 'all'
)
returns table (
  deleted_openalex_logs bigint,
  deleted_telemetry_events bigint,
  deleted_feedback bigint
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deleted_openalex bigint := 0;
  v_deleted_events bigint := 0;
  v_deleted_feedback bigint := 0;
begin
  if p_scope not in ('all', 'telemetry', 'feedback') then
    raise exception 'Ámbito de borrado inválido: %', p_scope;
  end if;

  if p_scope in ('all', 'telemetry') then
    delete from public.beta_openalex_filter_logs;
    get diagnostics v_deleted_openalex = row_count;

    delete from public.beta_telemetry_events;
    get diagnostics v_deleted_events = row_count;
  end if;

  if p_scope in ('all', 'feedback') then
    delete from public.beta_feedback;
    get diagnostics v_deleted_feedback = row_count;
  end if;

  return query select v_deleted_openalex, v_deleted_events, v_deleted_feedback;
end;
$$;

revoke all on function public.purge_beta_telemetry_data(text) from public, anon, authenticated;
grant execute on function public.purge_beta_telemetry_data(text) to service_role;
