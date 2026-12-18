import {
  getBetaAllowlistConfig,
  resolveBetaPolicy,
  type BetaAccessDenialReason,
  type BetaAccessPolicy,
  type BetaAuthUserInput,
} from '@/lib/beta/allowlist';
import { computePseudonymousUserId } from '@/lib/beta/salt';
import { isSupabaseConfigured } from '@/lib/supabase/config';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export interface BetaAccessContext extends BetaAccessPolicy {
  closedBetaEnabled: boolean;
  betaUnavailable?: boolean;
  supabaseConfigured: boolean;
  internalUserId: string | null;
}

/**
 * Deriva un identificador pseudónimo interno mediante HMAC-SHA256 con prefijo de dominio,
 * independiente del orden de la allowlist y sin incluir el userId real ni el correo.
 * Devuelve null si BETA_TELEMETRY_SALT falta o no es válida.
 */
export function buildInternalUserId(
  userId: string | null | undefined
): string | null {
  return computePseudonymousUserId(userId);
}

export async function getBetaAccessContext(): Promise<BetaAccessContext> {
  const config = getBetaAllowlistConfig();
  const supabaseConfigured = isSupabaseConfigured();

  if (!supabaseConfigured) {
    const policy = resolveBetaPolicy(null, config);
    return {
      ...policy,
      closedBetaEnabled: config.closedBetaEnabled,
      betaUnavailable: config.betaUnavailable,
      supabaseConfigured: false,
      internalUserId: null,
      ...(config.closedBetaEnabled
        ? { reason: 'supabase_not_configured' as const }
        : {}),
    };
  }

  let user: BetaAuthUserInput | null = null;
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.auth.getUser();
    if (!error && data.user) {
      user = {
        id: data.user.id,
        email: data.user.email ?? null,
        email_confirmed_at: data.user.email_confirmed_at ?? null,
      };
    }
  } catch {
    user = null;
  }

  const policy = resolveBetaPolicy(user, config);
  const internalUserId = buildInternalUserId(policy.userId);

  return {
    ...policy,
    closedBetaEnabled: config.closedBetaEnabled,
    betaUnavailable: config.betaUnavailable,
    supabaseConfigured: true,
    internalUserId,
  };
}

export interface BetaApiGuardOptions {
  requireAuth?: boolean;
  requireOwner?: boolean;
  requireValidationAccess?: boolean;
}

export type BetaApiGuardResult =
  | { ok: true; context: BetaAccessContext }
  | { ok: false; response: Response };

function buildDeniedResponse(
  status: number,
  error: string,
  code: string
): Response {
  return Response.json({ error, code }, { status });
}

export async function requireBetaApiAccess(
  options: BetaApiGuardOptions = {}
): Promise<BetaApiGuardResult> {
  const context = await getBetaAccessContext();

  if (context.betaUnavailable || context.reason === 'beta_unavailable') {
    return {
      ok: false,
      response: buildDeniedResponse(
        503,
        'El acceso a PhysioResearch no está disponible en este momento.',
        'ACCESS_UNAVAILABLE'
      ),
    };
  }

  if (options.requireOwner) {
    if (!context.supabaseConfigured) {
      return {
        ok: false,
        response: buildDeniedResponse(
          503,
          'Supabase no está configurado para verificar permisos del propietario.',
          'SUPABASE_NOT_CONFIGURED'
        ),
      };
    }
    if (!context.authenticated) {
      return {
        ok: false,
        response: buildDeniedResponse(
          401,
          'Debes iniciar sesión como propietario para acceder a este recurso.',
          'AUTH_REQUIRED'
        ),
      };
    }
    if (!context.canAccessBetaAdmin) {
      return {
        ok: false,
        response: buildDeniedResponse(
          403,
          'Acceso restringido exclusivamente al propietario de PhysioResearch.',
          'BETA_OWNER_REQUIRED'
        ),
      };
    }
    return { ok: true, context };
  }

  if (options.requireValidationAccess) {
    if (!context.supabaseConfigured) {
      return {
        ok: false,
        response: buildDeniedResponse(
          503,
          'Supabase no está configurado. La validación clínica requiere autenticación.',
          'SUPABASE_NOT_CONFIGURED'
        ),
      };
    }
    if (!context.authenticated) {
      return {
        ok: false,
        response: buildDeniedResponse(
          401,
          'Debes iniciar sesión para acceder a la validación clínica.',
          'AUTH_REQUIRED'
        ),
      };
    }
    if (!context.allowedInApp) {
      return {
        ok: false,
        response: buildDeniedResponse(
          403,
          'Tu cuenta no está autorizada en esta beta cerrada.',
          'BETA_NOT_ALLOWLISTED'
        ),
      };
    }
    if (!context.canAccessValidation) {
      return {
        ok: false,
        response: buildDeniedResponse(
          403,
          'El panel de validación está restringido al propietario o cuentas autorizadas expresamente.',
          'VALIDATION_ACCESS_RESTRICTED'
        ),
      };
    }
    return { ok: true, context };
  }

  if (context.closedBetaEnabled) {
    if (!context.supabaseConfigured) {
      return {
        ok: false,
        response: buildDeniedResponse(
          503,
          'La beta cerrada requiere Supabase Auth configurado en el servidor.',
          'SUPABASE_NOT_CONFIGURED'
        ),
      };
    }
    if (!context.authenticated) {
      return {
        ok: false,
        response: buildDeniedResponse(
          401,
          'Acceso privado: inicia sesión con una cuenta invitada a la beta.',
          'BETA_AUTH_REQUIRED'
        ),
      };
    }
    if (!context.allowedInApp) {
      return {
        ok: false,
        response: buildDeniedResponse(
          403,
          getBetaDenialMessage(context.reason),
          'BETA_NOT_ALLOWLISTED'
        ),
      };
    }
    return { ok: true, context };
  }

  if (options.requireAuth && !context.authenticated) {
    return {
      ok: false,
      response: buildDeniedResponse(
        401,
        'Debes iniciar sesión para acceder a este recurso.',
        'AUTH_REQUIRED'
      ),
    };
  }

  return { ok: true, context };
}

export function getBetaDenialMessage(
  reason?: BetaAccessDenialReason
): string {
  switch (reason) {
    case 'unconfirmed_email':
      return 'Debes confirmar tu correo electrónico mediante el enlace de acceso antes de entrar.';
    case 'not_allowlisted':
      return 'Esta cuenta no está incluida en la lista de acceso de la beta cerrada.';
    case 'owner_required':
      return 'Acceso restringido al propietario.';
    case 'validation_not_authorized':
      return 'El módulo /validation está reservado al propietario salvo autorización expresa.';
    case 'supabase_not_configured':
      return 'El servicio de autenticación no está disponible en este entorno.';
    case 'beta_unavailable':
      return 'El acceso a PhysioResearch no está disponible en este momento.';
    case 'unauthenticated':
    default:
      return 'Acceso restringido a participantes invitados a la beta cerrada.';
  }
}
