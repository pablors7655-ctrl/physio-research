-- =============================================================================
-- PhysioResearch — Fase 6 Módulo D: Relaciones de claims y trazabilidad fina
-- =============================================================================

alter table public.session_claims
  drop constraint if exists session_claims_evidence_relationship_check;

alter table public.session_claims
  add constraint session_claims_evidence_relationship_check
  check (
    evidence_relationship in (
      'direct_support',
      'partial_support',
      'contradictory',
      'indirect_evidence',
      'insufficient_evidence'
    )
  );

alter table public.session_claims
  add column if not exists source_sections text[] not null default '{}',
  add column if not exists evidence_excerpt text;
