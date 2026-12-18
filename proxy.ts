import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import {
  getBetaAllowlistConfig,
  resolveBetaPolicy,
  type BetaAccessPolicy,
} from '@/lib/beta/allowlist';
import { getSupabaseConfig } from '@/lib/supabase/config';

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const config = getSupabaseConfig();
  const allowlistConfig = getBetaAllowlistConfig();
  const closedBeta = allowlistConfig.closedBetaEnabled;

  if (allowlistConfig.betaUnavailable) {
    if (pathname.startsWith('/api/')) {
      return NextResponse.json(
        {
          error: 'El acceso a PhysioResearch no está disponible en este momento.',
          code: 'ACCESS_UNAVAILABLE',
        },
        { status: 503 }
      );
    }
    if (pathname !== '/') {
      return new NextResponse(
        'El acceso a PhysioResearch no está disponible en este momento.',
        {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        }
      );
    }
    return NextResponse.next({ request });
  }

  const isBetaAdminPage =
    pathname === '/beta-admin' || pathname.startsWith('/beta-admin/');
  const isBetaAdminApi = pathname.startsWith('/api/beta/admin');
  const isValidationPage =
    pathname === '/validation' || pathname.startsWith('/validation/');
  const isValidationApi = pathname.startsWith('/api/validation');
  const isPublicAuthApi = pathname === '/api/auth/magic-link';
  const isProtectedApi = pathname.startsWith('/api/') && !isPublicAuthApi;

  if (!config) {
    if (isBetaAdminApi || (closedBeta && isProtectedApi)) {
      return NextResponse.json(
        {
          error: 'Supabase Auth no está configurado en este entorno.',
          code: 'SUPABASE_NOT_CONFIGURED',
        },
        { status: 503 }
      );
    }
    if (isBetaAdminPage || (closedBeta && isValidationPage)) {
      return new NextResponse(
        'Acceso restringido: Supabase Auth no está configurado.',
        {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        }
      );
    }
    return NextResponse.next({ request });
  }

  let response = NextResponse.next({ request });

  const supabase = createServerClient(config.url, config.anonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        for (const { name, value } of cookiesToSet) {
          request.cookies.set(name, value);
        }
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) {
          response.cookies.set(name, value, options);
        }
      },
    },
  });

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const policy: BetaAccessPolicy = resolveBetaPolicy(
    user
      ? {
          id: user.id,
          email: user.email ?? null,
          email_confirmed_at: user.email_confirmed_at ?? null,
        }
      : null,
    allowlistConfig
  );

  if (isBetaAdminApi) {
    if (!policy.authenticated) {
      return NextResponse.json(
        { error: 'Debes iniciar sesión como propietario.', code: 'AUTH_REQUIRED' },
        { status: 401 }
      );
    }
    if (!policy.canAccessBetaAdmin) {
      return NextResponse.json(
        {
          error: 'Acceso restringido exclusivamente al propietario.',
          code: 'BETA_OWNER_REQUIRED',
        },
        { status: 403 }
      );
    }
  }

  if (isBetaAdminPage) {
    if (!policy.authenticated) {
      return NextResponse.redirect(new URL('/', request.url));
    }
    if (!policy.canAccessBetaAdmin) {
      return new NextResponse(
        'Acceso restringido exclusivamente al propietario.',
        {
          status: 403,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        }
      );
    }
  }

  if (
    isValidationPage &&
    (closedBeta || allowlistConfig.hasAnyAllowlistConfigured)
  ) {
    if (!policy.authenticated) {
      return NextResponse.redirect(new URL('/', request.url));
    }
    if (!policy.allowedInApp || !policy.canAccessValidation) {
      return new NextResponse(
        'El panel de validación está restringido al propietario.',
        {
          status: 403,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        }
      );
    }
  }

  if (closedBeta && isProtectedApi) {
    if (!policy.authenticated) {
      return NextResponse.json(
        {
          error: 'Acceso privado: inicia sesión con una cuenta invitada a la beta.',
          code: 'BETA_AUTH_REQUIRED',
        },
        { status: 401 }
      );
    }
    if (!policy.allowedInApp) {
      return NextResponse.json(
        {
          error: 'Esta cuenta no está autorizada en la beta cerrada.',
          code: 'BETA_NOT_ALLOWLISTED',
        },
        { status: 403 }
      );
    }
    if (isValidationApi && !policy.canAccessValidation) {
      return NextResponse.json(
        {
          error: 'El panel de validación está restringido al propietario.',
          code: 'VALIDATION_ACCESS_RESTRICTED',
        },
        { status: 403 }
      );
    }
  }

  return response;
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
};
