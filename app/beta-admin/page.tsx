import Link from 'next/link';
import { connection } from 'next/server';
import { Suspense } from 'react';
import { BetaAdminDashboard } from '@/components/physio/beta-admin-dashboard';
import { getBetaAccessContext } from '@/lib/beta/auth';

export async function BetaAdminPageContent() {
  if (!process.env.VITEST) {
    await connection();
  }
  const access = await getBetaAccessContext();

  if (
    access.betaUnavailable ||
    !access.authenticated ||
    !access.canAccessBetaAdmin
  ) {
    const isUnavailable = Boolean(access.betaUnavailable);
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#F7F8F9] px-4 py-12">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm">
          <h1 className="text-base font-semibold text-slate-900">
            {isUnavailable
              ? 'Acceso no disponible'
              : 'Acceso restringido al propietario'}
          </h1>
          <p className="mt-2 text-xs leading-relaxed text-slate-600">
            {isUnavailable
              ? 'El acceso a PhysioResearch no está disponible en este momento.'
              : 'El panel privado /beta-admin solo es accesible para la cuenta del propietario configurada en el servidor.'}
          </p>
          <Link
            href="/"
            className="mt-4 inline-flex items-center justify-center rounded-lg bg-[#0F5E59] px-4 py-2 text-xs font-medium text-white hover:bg-[#0B4A46]"
          >
            Volver a PhysioResearch
          </Link>
        </div>
      </main>
    );
  }

  const hasServiceRoleKey = Boolean(
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
  );

  return (
    <BetaAdminDashboard
      supabaseConfigured={access.supabaseConfigured}
      hasServiceRoleKey={hasServiceRoleKey}
    />
  );
}

export default function BetaAdminPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#F7F8F9]" />}>
      <BetaAdminPageContent />
    </Suspense>
  );
}
