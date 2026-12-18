export type BetaActorRole = 'owner' | 'participant' | 'unauthorized';

export type BetaAccessDenialReason =
  | 'unauthenticated'
  | 'unconfirmed_email'
  | 'not_allowlisted'
  | 'owner_required'
  | 'validation_not_authorized'
  | 'supabase_not_configured'
  | 'beta_unavailable';

export interface BetaAllowlistConfig {
  closedBetaEnabled: boolean;
  isProduction: boolean;
  betaUnavailable: boolean;
  ownerEmails: string[];
  ownerUserIds: string[];
  invitedEmails: string[];
  validationAllowedEmails: string[];
  hasAnyAllowlistConfigured: boolean;
}

export function isProductionRuntime(): boolean {
  if (
    process.env.VERCEL_ENV === 'production' ||
    process.env.VERCEL_ENV === 'preview'
  ) {
    return true;
  }
  return (
    process.env.NODE_ENV !== 'development' &&
    process.env.NODE_ENV !== 'test'
  );
}

export interface BetaAuthUserInput {
  id: string;
  email?: string | null;
  email_confirmed_at?: string | null;
}

export interface BetaAccessPolicy {
  authenticated: boolean;
  userId: string | null;
  role: BetaActorRole;
  allowedInApp: boolean;
  canAccessValidation: boolean;
  canAccessBetaAdmin: boolean;
  reason?: BetaAccessDenialReason;
}

function parseEmailList(raw: string | undefined): string[] {
  if (!raw) return [];
  return Array.from(
    new Set(
      raw
        .split(/[,\n;]+/)
        .map((item) => item.trim().toLowerCase())
        .filter(Boolean)
    )
  );
}

function parseIdList(raw: string | undefined): string[] {
  if (!raw) return [];
  return Array.from(
    new Set(
      raw
        .split(/[,\n;]+/)
        .map((item) => item.trim().toLowerCase())
        .filter(Boolean)
    )
  );
}

export function getBetaAllowlistConfig(): BetaAllowlistConfig {
  const closedBetaEnabled = process.env.CLOSED_BETA_ENABLED === 'true';
  const isProduction = isProductionRuntime();
  const betaUnavailable = isProduction && !closedBetaEnabled;
  const ownerEmails = parseEmailList(process.env.BETA_OWNER_EMAIL);
  const ownerUserIds = parseIdList(process.env.BETA_OWNER_USER_ID);
  const invitedEmails = parseEmailList(process.env.BETA_INVITED_EMAILS);
  const validationAllowedEmails = parseEmailList(
    process.env.BETA_VALIDATION_ALLOWED_EMAILS
  );

  const hasAnyAllowlistConfigured =
    ownerEmails.length > 0 ||
    ownerUserIds.length > 0 ||
    invitedEmails.length > 0 ||
    validationAllowedEmails.length > 0;

  return {
    closedBetaEnabled,
    isProduction,
    betaUnavailable,
    ownerEmails,
    ownerUserIds,
    invitedEmails,
    validationAllowedEmails,
    hasAnyAllowlistConfigured,
  };
}

export function isClosedBetaEnabled(): boolean {
  return process.env.CLOSED_BETA_ENABLED === 'true';
}

export function isEmailAllowlistedForBeta(
  email: string | null | undefined,
  config: BetaAllowlistConfig = getBetaAllowlistConfig()
): boolean {
  const normalized = email?.trim().toLowerCase();
  if (!normalized) return false;
  return (
    config.ownerEmails.includes(normalized) ||
    config.invitedEmails.includes(normalized)
  );
}

export function resolveBetaPolicy(
  user: BetaAuthUserInput | null | undefined,
  config: BetaAllowlistConfig = getBetaAllowlistConfig()
): BetaAccessPolicy {
  if (config.betaUnavailable) {
    return {
      authenticated: Boolean(user && user.id),
      userId: user?.id ?? null,
      role: 'unauthorized',
      allowedInApp: false,
      canAccessValidation: false,
      canAccessBetaAdmin: false,
      reason: 'beta_unavailable',
    };
  }

  if (!user || !user.id) {
    return {
      authenticated: false,
      userId: null,
      role: 'unauthorized',
      allowedInApp: !config.closedBetaEnabled,
      canAccessValidation: false,
      canAccessBetaAdmin: false,
      reason: 'unauthenticated',
    };
  }

  const normalizedEmail = user.email?.trim().toLowerCase() ?? null;
  const normalizedId = user.id.trim().toLowerCase();
  const emailConfirmed =
    user.email_confirmed_at === undefined
      ? true
      : Boolean(user.email_confirmed_at);

  if (user.email_confirmed_at === null && config.closedBetaEnabled) {
    return {
      authenticated: true,
      userId: user.id,
      role: 'unauthorized',
      allowedInApp: false,
      canAccessValidation: false,
      canAccessBetaAdmin: false,
      reason: 'unconfirmed_email',
    };
  }

  const isOwnerById = config.ownerUserIds.includes(normalizedId);
  const isOwnerByEmail = Boolean(
    normalizedEmail &&
      emailConfirmed &&
      config.ownerEmails.includes(normalizedEmail)
  );
  const isOwner = isOwnerById || isOwnerByEmail;

  if (isOwner) {
    return {
      authenticated: true,
      userId: user.id,
      role: 'owner',
      allowedInApp: true,
      canAccessValidation: true,
      canAccessBetaAdmin: true,
    };
  }

  const isInvited = Boolean(
    normalizedEmail &&
      emailConfirmed &&
      config.invitedEmails.includes(normalizedEmail)
  );

  if (isInvited) {
    const validationExplicitlyAuthorized = Boolean(
      normalizedEmail &&
        config.validationAllowedEmails.includes(normalizedEmail)
    );
    return {
      authenticated: true,
      userId: user.id,
      role: 'participant',
      allowedInApp: true,
      canAccessValidation: validationExplicitlyAuthorized,
      canAccessBetaAdmin: false,
      ...(validationExplicitlyAuthorized
        ? {}
        : { reason: 'validation_not_authorized' as const }),
    };
  }

  if (config.closedBetaEnabled) {
    return {
      authenticated: true,
      userId: user.id,
      role: 'unauthorized',
      allowedInApp: false,
      canAccessValidation: false,
      canAccessBetaAdmin: false,
      reason: 'not_allowlisted',
    };
  }

  const validationAllowedInOpenMode = !config.hasAnyAllowlistConfigured
    ? true
    : Boolean(
        normalizedEmail &&
          emailConfirmed &&
          config.validationAllowedEmails.includes(normalizedEmail)
      );

  return {
    authenticated: true,
    userId: user.id,
    role: 'participant',
    allowedInApp: true,
    canAccessValidation: validationAllowedInOpenMode,
    canAccessBetaAdmin: false,
    ...(validationAllowedInOpenMode
      ? {}
      : { reason: 'validation_not_authorized' as const }),
  };
}
