import { createSupabaseAdminClient } from '@/lib/supabase/server';

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

const globalForRateLimit = globalThis as typeof globalThis & {
  __physioRateLimitMap?: Map<string, RateLimitBucket>;
};

const buckets =
  globalForRateLimit.__physioRateLimitMap ??
  (globalForRateLimit.__physioRateLimitMap = new Map<string, RateLimitBucket>());

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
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
  now = Date.now()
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
    };
  }

  if (current.count >= limit) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.max(1, Math.ceil((current.resetAt - now) / 1000)),
    };
  }

  current.count += 1;
  return {
    allowed: true,
    remaining: Math.max(0, limit - current.count),
    retryAfterSeconds: Math.max(1, Math.ceil((current.resetAt - now) / 1000)),
  };
}

/**
 * Rate limiter compartido multi-instancia usando Supabase `public.api_rate_limits`
 * cuando SUPABASE_SERVICE_ROLE_KEY está disponible; de lo contrario, usa memoria local.
 */
export async function checkRateLimitAsync(
  key: string,
  limit: number,
  windowMs: number
): Promise<RateLimitResult> {
  const admin = createSupabaseAdminClient();
  if (!admin) {
    return checkRateLimit(key, limit, windowMs);
  }

  try {
    const now = Date.now();
    const { data: row, error } = await admin
      .from('api_rate_limits')
      .select('bucket_key, count, reset_at')
      .eq('bucket_key', key)
      .maybeSingle();

    if (error) {
      return checkRateLimit(key, limit, windowMs, now);
    }

    const resetMs = row?.reset_at ? new Date(row.reset_at).getTime() : 0;
    if (!row || resetMs <= now) {
      const nextReset = new Date(now + windowMs).toISOString();
      await admin.from('api_rate_limits').upsert({
        bucket_key: key,
        count: 1,
        reset_at: nextReset,
      });
      return {
        allowed: true,
        remaining: Math.max(0, limit - 1),
        retryAfterSeconds: Math.ceil(windowMs / 1000),
      };
    }

    if (row.count >= limit) {
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.max(1, Math.ceil((resetMs - now) / 1000)),
      };
    }

    await admin
      .from('api_rate_limits')
      .update({ count: row.count + 1 })
      .eq('bucket_key', key);

    return {
      allowed: true,
      remaining: Math.max(0, limit - (row.count + 1)),
      retryAfterSeconds: Math.max(1, Math.ceil((resetMs - now) / 1000)),
    };
  } catch {
    return checkRateLimit(key, limit, windowMs);
  }
}

export function resetRateLimitsForTest() {
  buckets.clear();
}
