import { z } from 'zod';
import {
  getBetaAllowlistConfig,
  isClosedBetaEnabled,
  isEmailAllowlistedForBeta,
} from '@/lib/beta/allowlist';
import { checkRateLimitAsync, getClientIp } from '@/lib/security/rate-limit';
import { isSupabaseConfigured } from '@/lib/supabase/config';
import { createSupabaseServerClient } from '@/lib/supabase/server';

const MagicLinkRequestSchema = z.object({
  email: z
    .string()
    .trim()
    .email('Introduce un correo electrónico válido.')
    .max(254, 'Correo electrónico demasiado largo.'),
});

export async function POST(request: Request) {
  const clientIp = getClientIp(request);
  const rate = await checkRateLimitAsync(`auth:magic:${clientIp}`, 6, 60_000);
  if (!rate.allowed) {
    return Response.json(
      {
        error:
          'Demasiadas solicitudes de acceso. Espera un minuto antes de volver a intentarlo.',
      },
      {
        status: 429,
        headers: { 'Retry-After': String(rate.retryAfterSeconds) },
      }
    );
  }

  if (!isSupabaseConfigured()) {
    return Response.json(
      {
        error: 'Supabase Auth no está configurado en el servidor.',
        code: 'SUPABASE_NOT_CONFIGURED',
      },
      { status: 503 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      { error: 'Cuerpo JSON inválido en la solicitud.' },
      { status: 400 }
    );
  }

  const parsed = MagicLinkRequestSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      {
        error:
          parsed.error.issues[0]?.message ?? 'Correo electrónico inválido.',
      },
      { status: 400 }
    );
  }

  const normalizedEmail = parsed.data.email.trim().toLowerCase();
  const allowlistConfig = getBetaAllowlistConfig();

  if (
    isClosedBetaEnabled() &&
    !isEmailAllowlistedForBeta(normalizedEmail, allowlistConfig)
  ) {
    return Response.json(
      {
        error:
          'Este correo no figura en la lista de acceso de la beta cerrada.',
        code: 'BETA_NOT_ALLOWLISTED',
      },
      { status: 403 }
    );
  }

  const origin = new URL(request.url).origin;
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.signInWithOtp({
    email: normalizedEmail,
    options: {
      emailRedirectTo: `${origin}/auth/callback`,
      shouldCreateUser: true,
    },
  });

  if (error) {
    return Response.json(
      {
        error:
          'No se pudo enviar el enlace mágico en este momento. Verifica la configuración de correo en Supabase Auth.',
      },
      { status: 502 }
    );
  }

  return Response.json({
    sent: true,
    message:
      'Si tu cuenta está autorizada, recibirás un enlace de acceso en tu correo electrónico.',
  });
}
