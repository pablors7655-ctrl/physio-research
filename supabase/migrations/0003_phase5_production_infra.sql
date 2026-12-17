-- =============================================================================
-- PhysioResearch — Fase 5: Infraestructura multi-instancia y rigor científico
-- =============================================================================

-- 1. Ampliar valores permitidos en session_claims.evidence_relationship
alter table public.session_claims
  drop constraint if exists session_claims_evidence_relationship_check;

alter table public.session_claims
  add constraint session_claims_evidence_relationship_check
  check (
    evidence_relationship in (
      'direct_support',
      'partial_support',
      'contradictory',
      'insufficient_evidence'
    )
  );

-- 2. Almacén persistente de búsquedas activas (soporte multi-instancia / serverless)
create table if not exists public.ephemeral_search_sessions (
  search_id uuid primary key,
  user_id uuid references auth.users(id) on delete cascade,
  payload jsonb not null,
  full_text_by_study_id jsonb not null default '{}'::jsonb,
  latest_synthesis jsonb,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_ephemeral_search_sessions_user_id
  on public.ephemeral_search_sessions (user_id);

create index if not exists idx_ephemeral_search_sessions_expires_at
  on public.ephemeral_search_sessions (expires_at);

alter table public.ephemeral_search_sessions enable row level security;

drop policy if exists "ephemeral_search_select_own" on public.ephemeral_search_sessions;
create policy "ephemeral_search_select_own"
  on public.ephemeral_search_sessions for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "ephemeral_search_insert_own" on public.ephemeral_search_sessions;
create policy "ephemeral_search_insert_own"
  on public.ephemeral_search_sessions for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "ephemeral_search_update_own" on public.ephemeral_search_sessions;
create policy "ephemeral_search_update_own"
  on public.ephemeral_search_sessions for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "ephemeral_search_delete_own" on public.ephemeral_search_sessions;
create policy "ephemeral_search_delete_own"
  on public.ephemeral_search_sessions for delete
  to authenticated
  using ((select auth.uid()) = user_id);

grant select, insert, update, delete on public.ephemeral_search_sessions to authenticated;

-- 3. Tabla de rate limiting compartido (acceso exclusivo desde servidor vía service_role)
create table if not exists public.api_rate_limits (
  bucket_key text primary key,
  count integer not null,
  reset_at timestamptz not null
);

alter table public.api_rate_limits enable row level security;
