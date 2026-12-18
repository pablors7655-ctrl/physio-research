import { ClosedBetaGate } from '@/components/physio/closed-beta-gate';
import { PhysioSearchWorkbench } from '@/components/physio/physio-search-workbench';
import { getBetaAccessContext } from '@/lib/beta/auth';

export const dynamic = 'force-dynamic';

export default async function HomePage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const access = await getBetaAccessContext();
  const resolvedParams = searchParams ? await searchParams : undefined;
  const betaErrorParam = resolvedParams?.beta_error;
  const callbackError = Array.isArray(betaErrorParam)
    ? betaErrorParam[0]
    : (betaErrorParam ?? null);

  if (access.closedBetaEnabled && !access.allowedInApp) {
    return (
      <ClosedBetaGate
        supabaseConfigured={access.supabaseConfigured}
        authenticated={access.authenticated}
        reason={access.reason}
        callbackError={callbackError}
      />
    );
  }

  return (
    <PhysioSearchWorkbench
      supabaseConfigured={access.supabaseConfigured}
      canAccessValidation={access.canAccessValidation}
    />
  );
}
