-- =============================================================================
-- PhysioResearch — Fase 4: Esquema PostgreSQL y Políticas RLS en Supabase
-- =============================================================================

create extension if not exists pgcrypto;

-- -----------------------------------------------------------------------------
-- 1. Función utilitaria para actualizar `updated_at`
-- -----------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- 2. Perfiles de usuarios autenticados (`profiles`)
-- -----------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  full_name text,
  specialty text default 'Fisioterapia',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, full_name)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data->>'full_name', '')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- -----------------------------------------------------------------------------
-- 3. Sesiones de investigación clínica (`research_sessions`)
-- -----------------------------------------------------------------------------
create table if not exists public.research_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  original_question text not null,
  search_strategy jsonb not null,
  sources_consulted jsonb not null,
  clinical_synthesis jsonb,
  synthesis_metadata jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_research_sessions_user_updated
  on public.research_sessions (user_id, updated_at desc);

drop trigger if exists trg_research_sessions_updated_at on public.research_sessions;
create trigger trg_research_sessions_updated_at
  before update on public.research_sessions
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 4. Estudios recuperados por sesión (`session_studies`)
-- -----------------------------------------------------------------------------
create table if not exists public.session_studies (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.research_sessions(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  study_key text not null,
  citation_number integer,
  study_data jsonb not null,
  full_text_sections jsonb,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  unique (session_id, study_key)
);

create index if not exists idx_session_studies_session_order
  on public.session_studies (session_id, sort_order asc);

-- -----------------------------------------------------------------------------
-- 5. Afirmaciones trazables por sesión (`session_claims`)
-- -----------------------------------------------------------------------------
create table if not exists public.session_claims (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.research_sessions(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  claim_id text not null,
  claim_text text not null,
  supporting_study_ids text[] not null default '{}',
  contradicting_study_ids text[] not null default '{}',
  evidence_relationship text not null check (
    evidence_relationship in ('direct_support', 'partial_support', 'contradictory')
  ),
  source_location text not null check (
    source_location in ('abstract', 'full_text', 'abstract_and_full_text')
  ),
  confidence_or_uncertainty text not null,
  explanation text not null,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  unique (session_id, claim_id)
);

create index if not exists idx_session_claims_session_order
  on public.session_claims (session_id, sort_order asc);

-- -----------------------------------------------------------------------------
-- 6. Row Level Security (RLS)
-- -----------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.research_sessions enable row level security;
alter table public.session_studies enable row level security;
alter table public.session_claims enable row level security;

-- Políticas para `profiles`
drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own"
  on public.profiles for select
  to authenticated
  using ((select auth.uid()) = id);

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own"
  on public.profiles for update
  to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

-- Políticas para `research_sessions`
drop policy if exists "research_sessions_select_own" on public.research_sessions;
create policy "research_sessions_select_own"
  on public.research_sessions for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "research_sessions_insert_own" on public.research_sessions;
create policy "research_sessions_insert_own"
  on public.research_sessions for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "research_sessions_update_own" on public.research_sessions;
create policy "research_sessions_update_own"
  on public.research_sessions for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "research_sessions_delete_own" on public.research_sessions;
create policy "research_sessions_delete_own"
  on public.research_sessions for delete
  to authenticated
  using ((select auth.uid()) = user_id);

-- Políticas para `session_studies`
drop policy if exists "session_studies_select_own" on public.session_studies;
create policy "session_studies_select_own"
  on public.session_studies for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "session_studies_insert_own" on public.session_studies;
create policy "session_studies_insert_own"
  on public.session_studies for insert
  to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.research_sessions rs
      where rs.id = session_id and rs.user_id = (select auth.uid())
    )
  );

drop policy if exists "session_studies_update_own" on public.session_studies;
create policy "session_studies_update_own"
  on public.session_studies for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "session_studies_delete_own" on public.session_studies;
create policy "session_studies_delete_own"
  on public.session_studies for delete
  to authenticated
  using ((select auth.uid()) = user_id);

-- Políticas para `session_claims`
drop policy if exists "session_claims_select_own" on public.session_claims;
create policy "session_claims_select_own"
  on public.session_claims for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "session_claims_insert_own" on public.session_claims;
create policy "session_claims_insert_own"
  on public.session_claims for insert
  to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.research_sessions rs
      where rs.id = session_id and rs.user_id = (select auth.uid())
    )
  );

drop policy if exists "session_claims_update_own" on public.session_claims;
create policy "session_claims_update_own"
  on public.session_claims for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "session_claims_delete_own" on public.session_claims;
create policy "session_claims_delete_own"
  on public.session_claims for delete
  to authenticated
  using ((select auth.uid()) = user_id);

grant select, update on public.profiles to authenticated;
grant select, insert, update, delete on public.research_sessions to authenticated;
grant select, insert, update, delete on public.session_studies to authenticated;
grant select, insert, update, delete on public.session_claims to authenticated;
