export function getSupabaseConfig(): {
  url: string;
  anonKey: string;
} | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const anonKey = (
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  )?.trim();

  if (!url || !anonKey) {
    return null;
  }

  return { url, anonKey };
}

export function isSupabaseConfigured(): boolean {
  return getSupabaseConfig() !== null;
}

export interface InfrastructurePersistenceStatus {
  env: {
    hasSupabaseUrl: boolean;
    hasSupabaseAnonKey: boolean;
    hasServiceRoleKey: boolean;
    hasGeminiApiKey: boolean;
    requireAuthForSynthesis: boolean;
    requirePersistentRateLimit: boolean;
  };
  rateLimitBackend: 'supabase_rpc' | 'memory_fallback';
  ephemeralSessionsBackend:
    | 'supabase_service_role_and_rls'
    | 'supabase_authenticated_rls_plus_memory_fallback'
    | 'memory_only';
  humanValidationBackend: 'supabase_authenticated_rls' | 'unconfigured';
  missingForProduction: string[];
}

/**
 * Resume de forma segura el estado de infraestructura y persistencia sin
 * exponer valores de claves ni secretos.
 */
export function getInfrastructurePersistenceStatus(): InfrastructurePersistenceStatus {
  const hasSupabaseUrl = Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL?.trim());
  const hasSupabaseAnonKey = Boolean(
    (
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
    )?.trim()
  );
  const hasServiceRoleKey = Boolean(
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
  );
  const hasGeminiApiKey = Boolean(
    (process.env.GOOGLE_GENERATIVE_AI_API_KEY ?? process.env.GEMINI_API_KEY)?.trim()
  );
  const requireAuthForSynthesis =
    process.env.REQUIRE_AUTH_FOR_SYNTHESIS === 'true';
  const requirePersistentRateLimit =
    process.env.REQUIRE_PERSISTENT_RATE_LIMIT === 'true';

  const supabaseReady = hasSupabaseUrl && hasSupabaseAnonKey;
  const rateLimitBackend =
    supabaseReady && hasServiceRoleKey ? 'supabase_rpc' : 'memory_fallback';
  const ephemeralSessionsBackend =
    supabaseReady && hasServiceRoleKey
      ? 'supabase_service_role_and_rls'
      : supabaseReady
        ? 'supabase_authenticated_rls_plus_memory_fallback'
        : 'memory_only';
  const humanValidationBackend = supabaseReady
    ? 'supabase_authenticated_rls'
    : 'unconfigured';

  const missingForProduction: string[] = [];
  if (!hasSupabaseUrl) missingForProduction.push('NEXT_PUBLIC_SUPABASE_URL');
  if (!hasSupabaseAnonKey) missingForProduction.push('NEXT_PUBLIC_SUPABASE_ANON_KEY');
  if (!hasServiceRoleKey) missingForProduction.push('SUPABASE_SERVICE_ROLE_KEY');
  if (!hasGeminiApiKey) missingForProduction.push('GOOGLE_GENERATIVE_AI_API_KEY');

  return {
    env: {
      hasSupabaseUrl,
      hasSupabaseAnonKey,
      hasServiceRoleKey,
      hasGeminiApiKey,
      requireAuthForSynthesis,
      requirePersistentRateLimit,
    },
    rateLimitBackend,
    ephemeralSessionsBackend,
    humanValidationBackend,
    missingForProduction,
  };
}
