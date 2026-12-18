import type { EmailOtpType } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import {
  getBetaAllowlistConfig,
  isClosedBetaEnabled,
  resolveBetaPolicy,
} from '@/lib/beta/allowlist';
import { isSupabaseConfigured } from '@/lib/supabase/config';
import { createSupabaseServerClient } from '@/lib/supabase/server';

const ALLOWED_OTP_TYPES = new Set<EmailOtpType>([
  'signup',
  'invite',
  'magiclink',
  'recovery',
  'email_change',
  'email',
]);

function sanitizeNextPath(rawNext: string | null): string {
  if (!rawNext) return '/';
  if (rawNext.startsWith('/') && !rawNext.startsWith('//')) {
    return rawNext;
  }
  return '/';
}

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get('code');
  const tokenHash = searchParams.get('token_hash');
  const rawType = searchParams.get('type');
  const next = sanitizeNextPath(searchParams.get('next'));

  if (!isSupabaseConfigured()) {
    return NextResponse.redirect(`${origin}/`);
  }

  const supabase = await createSupabaseServerClient();
  let authSucceeded = false;

  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    authSucceeded = !error;
  } else if (tokenHash && rawType && ALLOWED_OTP_TYPES.has(rawType as EmailOtpType)) {
    const { error } = await supabase.auth.verifyOtp({
      token_hash: tokenHash,
      type: rawType as EmailOtpType,
    });
    authSucceeded = !error;
  }

  if (!authSucceeded) {
    return NextResponse.redirect(`${origin}/?beta_error=auth_failed`);
  }

  if (isClosedBetaEnabled()) {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    const policy = resolveBetaPolicy(
      user
        ? {
            id: user.id,
            email: user.email ?? null,
            email_confirmed_at: user.email_confirmed_at ?? null,
          }
        : null,
      getBetaAllowlistConfig()
    );

    if (!policy.allowedInApp) {
      await supabase.auth.signOut();
      return NextResponse.redirect(`${origin}/?beta_error=unauthorized`);
    }
  }

  return NextResponse.redirect(`${origin}${next}`);
}
