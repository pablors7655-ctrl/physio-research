import { z } from 'zod';
import {
  getBetaAllowlistConfig,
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

const GENERIC_MAGIC_LINK_RESPONSE = {
  sent: true,
  message:
    'Si tu cuenta está autorizada, recibirás un enlace de acceso en tu correo electrónico.',
} as const;

export async function POST(request: Request) {
  const allowlistConfig = getBetaAllowlistConfig();
  if (allowlistConfig.betaUnavailable) {
    return Response.json(
      {
        error: 'El acceso a PhysioResearch no está disponible en este momento.',
        code: 'ACCESS_UNAVAILABLE',
      },
      { status: 503 }
    );
  }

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

  if (
    allowlistConfig.closedBetaEnabled &&
    !isEmailAllowlistedForBeta(normalizedEmail, allowlistConfig)
  ) {
    if (process.env.NODE_ENV !== 'test') {
      console.info(
        '[PhysioResearch][MagicLink] Solicitud omitida: correo fuera de la allowlist de beta cerrada.'
      );
    }
    return Response.json(GENERIC_MAGIC_LINK_RESPONSE);
  }

  const origin = new URL(request.url).origin;
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.signInWithOtp({
    email: normalizedEmail,
    options: {
      emailRedirectTo: `${origin}/auth/callback`,
      shouldCreateUser: false,
    },
  });

  if (error) {
    return Response.json(
      {
        error:
          'No se pudo enviar el enlace de acceso en este momento.',
      },
      { status: 502 }
    );
  }

  return Response.json(GENERIC_MAGIC_LINK_RESPONSE);
}
