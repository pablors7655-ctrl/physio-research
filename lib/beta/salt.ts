import { createHmac } from 'node:crypto';

export const MIN_TELEMETRY_SALT_LENGTH = 32;
export const USER_ID_HMAC_DOMAIN = 'physio-beta-uid:v1';

const WEAK_OR_PLACEHOLDER_SALTS = new Set([
  'physioresearch-closed-beta-v1',
  'changeme',
  'change-me',
  'default',
  'secret',
  'beta-salt',
  'telemetry-salt',
  'password',
  'test',
  '123456',
]);

export type TelemetrySaltValidation =
  | { valid: true; salt: string }
  | { valid: false; reason: 'missing' | 'too_short' | 'weak_salt' };

const globalForSaltWarn = globalThis as typeof globalThis & {
  __physioTelemetrySaltWarnedReasons?: Set<string>;
};

const warnedSaltReasons =
  globalForSaltWarn.__physioTelemetrySaltWarnedReasons ??
  (globalForSaltWarn.__physioTelemetrySaltWarnedReasons = new Set<string>());

export function validateTelemetrySalt(
  rawSalt: string | undefined = process.env.BETA_TELEMETRY_SALT
): TelemetrySaltValidation {
  const trimmed = rawSalt?.trim() ?? '';
  if (!trimmed) {
    return { valid: false, reason: 'missing' };
  }
  if (trimmed.length < MIN_TELEMETRY_SALT_LENGTH) {
    return { valid: false, reason: 'too_short' };
  }
  if (
    WEAK_OR_PLACEHOLDER_SALTS.has(trimmed.toLowerCase()) ||
    /^(.)\1+$/.test(trimmed)
  ) {
    return { valid: false, reason: 'weak_salt' };
  }
  return { valid: true, salt: trimmed };
}

export function reportInvalidTelemetrySaltOnce(
  reason: 'missing' | 'too_short' | 'weak_salt'
): void {
  if (warnedSaltReasons.has(reason)) return;
  warnedSaltReasons.add(reason);
  const detail =
    reason === 'missing'
      ? 'BETA_TELEMETRY_SALT no está configurada'
      : reason === 'too_short'
        ? `BETA_TELEMETRY_SALT tiene menos de ${MIN_TELEMETRY_SALT_LENGTH} caracteres`
        : 'BETA_TELEMETRY_SALT usa un valor débil o de ejemplo';

  console.warn(
    `[PhysioResearch][BetaTelemetry] ${detail}; se omite la generación de identificadores HMAC y la persistencia de telemetría.`
  );
}

export function computeKeyedTelemetryHmac(
  value: string,
  rawSalt?: string
): string | null {
  const validation = validateTelemetrySalt(rawSalt);
  if (!validation.valid) {
    reportInvalidTelemetrySaltOnce(validation.reason);
    return null;
  }
  return createHmac('sha256', validation.salt).update(value).digest('hex');
}

export function computePseudonymousUserId(
  userId: string | null | undefined,
  rawSalt?: string
): string | null {
  const cleanId = userId?.trim();
  if (!cleanId) return null;

  const validation = validateTelemetrySalt(rawSalt);
  if (!validation.valid) {
    reportInvalidTelemetrySaltOnce(validation.reason);
    return null;
  }

  const digest = createHmac('sha256', validation.salt)
    .update(`${USER_ID_HMAC_DOMAIN}:${cleanId}`)
    .digest('hex');
  return `usr_${digest.slice(0, 16)}`;
}

export function resetTelemetrySaltWarningsForTest(): void {
  warnedSaltReasons.clear();
}
