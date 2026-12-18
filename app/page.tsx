import { connection } from 'next/server';
import { Suspense } from 'react';
import { ClosedBetaGate } from '@/components/physio/closed-beta-gate';
import { PhysioSearchWorkbench } from '@/components/physio/physio-search-workbench';
import { getBetaAccessContext } from '@/lib/beta/auth';

export async function HomeContent({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!process.env.VITEST) {
    await connection();
  }
  const access = await getBetaAccessContext();
  const resolvedParams = searchParams ? await searchParams : undefined;
  const betaErrorParam = resolvedParams?.beta_error;
  const callbackError = Array.isArray(betaErrorParam)
    ? betaErrorParam[0]
    : (betaErrorParam ?? null);

  if (!access.allowedInApp || access.betaUnavailable) {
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
      canAccessBetaAdmin={access.canAccessBetaAdmin}
      closedBetaEnabled={access.closedBetaEnabled}
    />
  );
}

export default function HomePage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#F7F8F9]" />}>
      <HomeContent searchParams={searchParams} />
    </Suspense>
  );
}
