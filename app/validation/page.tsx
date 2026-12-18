import Link from 'next/link';
import { connection } from 'next/server';
import { Suspense } from 'react';
import { HumanValidationPanel } from '@/components/physio/human-validation-panel';
import { getBetaAccessContext } from '@/lib/beta/auth';

export async function ValidationPageContent() {
  if (!process.env.VITEST) {
    await connection();
  }
  const access = await getBetaAccessContext();

  if (
    access.betaUnavailable ||
    access.closedBetaEnabled ||
    !access.canAccessValidation
  ) {
    if (
      access.betaUnavailable ||
      !access.supabaseConfigured ||
      !access.authenticated ||
      !access.allowedInApp ||
      !access.canAccessValidation
    ) {
      return (
        <main className="flex min-h-screen items-center justify-center bg-[#F7F8F9] px-4 py-12">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm">
            <h1 className="text-base font-semibold text-slate-900">
              Acceso restringido
            </h1>
            <p className="mt-2 text-xs leading-relaxed text-slate-600">
              El panel de validación clínica está reservado exclusivamente al
              propietario o participantes con autorización expresa.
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
  }

  return (
    <HumanValidationPanel
      supabaseConfigured={access.supabaseConfigured}
      closedBetaEnabled={access.closedBetaEnabled}
    />
  );
}

export default function ValidationPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#F7F8F9]" />}>
      <ValidationPageContent />
    </Suspense>
  );
}
