-- =============================================================================
-- PhysioResearch — Fase 6.1 Módulo C: Ampliación operativa de validación humana
-- =============================================================================

alter table public.clinical_validation_reviews
  drop constraint if exists clinical_validation_reviews_review_status_check;

alter table public.clinical_validation_reviews
  add constraint clinical_validation_reviews_review_status_check
  check (
    review_status in (
      'pending',
      'pending_human_review',
      'in_progress',
      'reviewed',
      'approved',
      'needs_corrections'
    )
  );

alter table public.clinical_validation_reviews
  add column if not exists correction_recommendation text not null default '';
