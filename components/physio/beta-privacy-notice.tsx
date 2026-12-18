'use client';

import { ShieldCheck } from 'lucide-react';

export const BETA_PRIVACY_NOTICE_TEXT =
  'Esta versión experimental registra información técnica de las búsquedas y valoraciones opcionales para mejorar PhysioResearch. Introduce únicamente preguntas clínicas generales. No incluyas nombres, datos identificativos ni información clínica personal de pacientes.';

interface BetaPrivacyNoticeProps {
  compact?: boolean;
}

export function BetaPrivacyNotice({ compact = false }: BetaPrivacyNoticeProps) {
  return (
    <div
      role="note"
      aria-label="Aviso de privacidad de la beta experimental"
      className={`flex items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50/80 text-slate-600 ${
        compact ? 'px-3 py-2 text-[11px] leading-relaxed' : 'px-3.5 py-2.5 text-xs leading-relaxed'
      }`}
    >
      <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-[#0F5E59]" />
      <p>{BETA_PRIVACY_NOTICE_TEXT}</p>
    </div>
  );
}
