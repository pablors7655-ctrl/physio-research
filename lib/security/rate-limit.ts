import { createSupabaseAdminClient } from '@/lib/supabase/server';

export type RateLimitBackend = 'supabase_rpc' | 'memory_fallback';
export type RateLimitFallbackReason =
  | 'missing_service_role_key'
  | 'rpc_error'
  | 'strict_persistence_blocked';

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

const globalForRateLimit = globalThis as typeof globalThis & {
  __physioRateLimitMap?: Map<string, RateLimitBucket>;
  __physioRateLimitWarnedKeys?: Set<string>;
};

const buckets =
  globalForRateLimit.__physioRateLimitMap ??
  (globalForRateLimit.__physioRateLimitMap = new Map<string, RateLimitBucket>());

const warnedReasons =
  globalForRateLimit.__physioRateLimitWarnedKeys ??
  (globalForRateLimit.__physioRateLimitWarnedKeys = new Set<string>());

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
  backend: RateLimitBackend;
  fallbackReason?: RateLimitFallbackReason;
}

export function getRateLimitBackendStatus(): RateLimitBackend {
  return createSupabaseAdminClient() ? 'supabase_rpc' : 'memory_fallback';
}

function warnOnceOnFallback(reason: RateLimitFallbackReason, detail?: string) {
  if (process.env.NODE_ENV === 'test') return;
  const tag = `${reason}:${detail ?? ''}`;
  if (warnedReasons.has(tag)) return;
  warnedReasons.add(tag);
  console.warn(
    `[PhysioResearch][RateLimit] Ejecutando en memory_fallback (${reason})${detail ? `: ${detail}` : ''}.`
  );
}

export function getClientIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  const realIp = request.headers.get('x-real-ip')?.trim();
  if (realIp) return realIp;
  return 'local-client';
}

export function checkRateLimit(
  key: string,
  limit: number,
  windowMs: number,
  now = Date.now(),
  fallbackReason: RateLimitFallbackReason = 'missing_service_role_key'
): RateLimitResult {
  if (buckets.size > 1000) {
    for (const [k, v] of buckets.entries()) {
      if (v.resetAt <= now) buckets.delete(k);
    }
  }

  const current = buckets.get(key);
  if (!current || current.resetAt <= now) {
    buckets.set(key, {
      count: 1,
      resetAt: now + windowMs,
    });
    return {
      allowed: true,
      remaining: Math.max(0, limit - 1),
      retryAfterSeconds: Math.ceil(windowMs / 1000),
      backend: 'memory_fallback',
      fallbackReason,
    };
  }

  if (current.count >= limit) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.max(1, Math.ceil((current.resetAt - now) / 1000)),
      backend: 'memory_fallback',
      fallbackReason,
    };
  }

  current.count += 1;
  return {
    allowed: true,
    remaining: Math.max(0, limit - current.count),
    retryAfterSeconds: Math.max(1, Math.ceil((current.resetAt - now) / 1000)),
    backend: 'memory_fallback',
    fallbackReason,
  };
}

interface ConsumeRateLimitRpcRow {
  allowed: boolean;
  remaining: number;
  retry_after_seconds: number;
}

/**
 * Rate limiter compartido multi-instancia usando la función RPC atómica
 * `public.consume_api_rate_limit` en Supabase cuando SUPABASE_SERVICE_ROLE_KEY
 * está disponible; de lo contrario, registra explícitamente `memory_fallback`
 * (y bloquea si REQUIRE_PERSISTENT_RATE_LIMIT === 'true').
 */
export async function checkRateLimitAsync(
  key: string,
  limit: number,
  windowMs: number
): Promise<RateLimitResult> {
  const strictPersistence = process.env.REQUIRE_PERSISTENT_RATE_LIMIT === 'true';
  const admin = createSupabaseAdminClient();

  if (!admin) {
    warnOnceOnFallback('missing_service_role_key');
    if (strictPersistence) {
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: 60,
        backend: 'memory_fallback',
        fallbackReason: 'strict_persistence_blocked',
      };
    }
    return checkRateLimit(key, limit, windowMs, Date.now(), 'missing_service_role_key');
  }

  try {
    const { data, error } = await admin.rpc('consume_api_rate_limit', {
      p_bucket_key: key,
      p_limit: limit,
      p_window_ms: windowMs,
    });

    if (error) {
      warnOnceOnFallback('rpc_error', error.message);
      if (strictPersistence) {
        return {
          allowed: false,
          remaining: 0,
          retryAfterSeconds: 60,
          backend: 'memory_fallback',
          fallbackReason: 'strict_persistence_blocked',
        };
      }
      return checkRateLimit(key, limit, windowMs, Date.now(), 'rpc_error');
    }

    const row = Array.isArray(data)
      ? (data[0] as ConsumeRateLimitRpcRow | undefined)
      : (data as ConsumeRateLimitRpcRow | null);

    if (!row || typeof row.allowed !== 'boolean') {
      warnOnceOnFallback('rpc_error', 'Respuesta vacía o inesperada de RPC');
      if (strictPersistence) {
        return {
          allowed: false,
          remaining: 0,
          retryAfterSeconds: 60,
          backend: 'memory_fallback',
          fallbackReason: 'strict_persistence_blocked',
        };
      }
      return checkRateLimit(key, limit, windowMs, Date.now(), 'rpc_error');
    }

    return {
      allowed: row.allowed,
      remaining: Math.max(0, Number(row.remaining ?? 0)),
      retryAfterSeconds: Math.max(1, Number(row.retry_after_seconds ?? 1)),
      backend: 'supabase_rpc',
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'excepción de red/RPC';
    warnOnceOnFallback('rpc_error', msg);
    if (strictPersistence) {
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: 60,
        backend: 'memory_fallback',
        fallbackReason: 'strict_persistence_blocked',
      };
    }
    return checkRateLimit(key, limit, windowMs, Date.now(), 'rpc_error');
  }
}

export function resetRateLimitsForTest() {
  buckets.clear();
  warnedReasons.clear();
}
