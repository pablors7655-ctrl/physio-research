-- =============================================================================
-- PhysioResearch — Fase 4: Endurecimiento de seguridad e índices de FK
-- =============================================================================

-- Revocar ejecución pública/anónima/autenticada de la función trigger SECURITY DEFINER
revoke all on function public.handle_new_user() from public, anon, authenticated;

-- Índices cubriendo las claves foráneas `user_id` en tablas hijas
create index if not exists idx_session_studies_user_id
  on public.session_studies (user_id);

create index if not exists idx_session_claims_user_id
  on public.session_claims (user_id);
