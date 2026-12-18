'use client';

import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { NormalizedStudy } from '@/lib/types';
import {
  AlertTriangle,
  CheckCircle2,
  Flag,
  Loader2,
  MessageSquarePlus,
  Send,
  ThumbsDown,
  ThumbsUp,
} from 'lucide-react';

export type QuickSearchRating =
  | 'helpful'
  | 'partially_helpful'
  | 'not_helpful';

export type StudyFlagReasonKey =
  | 'not_relevant'
  | 'relevant_missing'
  | 'reference_issue'
  | 'interpretation_issue'
  | 'other';

interface StudyFlagReasonMeta {
  key: StudyFlagReasonKey;
  label: string;
  category:
    | 'relevance'
    | 'missing_evidence'
    | 'bug'
    | 'synthesis_quality'
    | 'other';
}

const STUDY_FLAG_REASONS: StudyFlagReasonMeta[] = [
  { key: 'not_relevant', label: 'No relevante', category: 'relevance' },
  {
    key: 'relevant_missing',
    label: 'Relevante pero faltante',
    category: 'missing_evidence',
  },
  {
    key: 'reference_issue',
    label: 'Referencia incorrecta/incompleta',
    category: 'bug',
  },
  {
    key: 'interpretation_issue',
    label: 'Problema de interpretación',
    category: 'synthesis_quality',
  },
  { key: 'other', label: 'Otro', category: 'other' },
];

interface BetaFeedbackBarProps {
  searchId: string;
  studies: NormalizedStudy[];
  supabaseConfigured: boolean;
  isAuthenticated: boolean;
  flaggedStudy: NormalizedStudy | null;
  onClearFlaggedStudy: () => void;
  onRequireAuth: () => void;
}

export function BetaFeedbackBar({
  searchId,
  studies,
  supabaseConfigured,
  isAuthenticated,
  flaggedStudy,
  onClearFlaggedStudy,
  onRequireAuth,
}: BetaFeedbackBarProps) {
  const [rating, setRating] = useState<QuickSearchRating | null>(null);
  const [problemNote, setProblemNote] = useState('');
  const [generalSubmitting, setGeneralSubmitting] = useState(false);
  const [generalSavedMsg, setGeneralSavedMsg] = useState<string | null>(null);
  const [generalError, setGeneralError] = useState<string | null>(null);

  const [studyPanelManualOpen, setStudyPanelManualOpen] = useState(false);
  const [selectedStudyId, setSelectedStudyId] = useState<string>('');
  const [manualPmid, setManualPmid] = useState('');
  const [manualDoi, setManualDoi] = useState('');
  const [flagReason, setFlagReason] =
    useState<StudyFlagReasonKey>('not_relevant');
  const [flagComment, setFlagComment] = useState('');
  const [flagSubmitting, setFlagSubmitting] = useState(false);
  const [flagSavedMsg, setFlagSavedMsg] = useState<string | null>(null);
  const [flagError, setFlagError] = useState<string | null>(null);

  const studyPanelOpen = studyPanelManualOpen || flaggedStudy !== null;
  const activeStudy =
    flaggedStudy ?? studies.find((s) => s.id === selectedStudyId) ?? null;

  const handleSubmitGeneral = async (e: FormEvent) => {
    e.preventDefault();
    if (!supabaseConfigured || !isAuthenticated) {
      onRequireAuth();
      return;
    }
    if (!rating && !problemNote.trim()) {
      setGeneralError(
        'Selecciona una valoración rápida o describe brevemente el problema.'
      );
      return;
    }

    setGeneralSubmitting(true);
    setGeneralError(null);
    setGeneralSavedMsg(null);

    try {
      const res = await fetch('/api/beta/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          searchId,
          targetType: 'search',
          ...(rating ? { rating } : {}),
          ...(problemNote.trim() ? { category: 'other' } : {}),
          comment: problemNote.trim(),
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setGeneralError(
          data.error ?? 'No se pudo guardar tu valoración en este momento.'
        );
        return;
      }

      setGeneralSavedMsg('Valoración opcional guardada. ¡Gracias!');
      setProblemNote('');
    } catch {
      setGeneralError('Error de red al enviar la valoración.');
    } finally {
      setGeneralSubmitting(false);
    }
  };

  const handleSubmitStudyFlag = async (e: FormEvent) => {
    e.preventDefault();
    if (!supabaseConfigured || !isAuthenticated) {
      onRequireAuth();
      return;
    }

    const reasonMeta =
      STUDY_FLAG_REASONS.find((r) => r.key === flagReason) ??
      STUDY_FLAG_REASONS[0];

    const resolvedStudyId =
      flagReason === 'relevant_missing'
        ? undefined
        : activeStudy?.id || undefined;
    const resolvedPmid =
      (flagReason === 'relevant_missing'
        ? manualPmid.trim()
        : activeStudy?.pmid ?? manualPmid.trim()) || undefined;
    const resolvedDoi =
      (flagReason === 'relevant_missing'
        ? manualDoi.trim()
        : activeStudy?.doi ?? manualDoi.trim()) || undefined;

    if (
      flagReason === 'relevant_missing' &&
      !resolvedPmid &&
      !resolvedDoi &&
      !flagComment.trim()
    ) {
      setFlagError(
        'Indica el PMID, DOI o título/nota del artículo faltante.'
      );
      return;
    }

    if (flagReason !== 'relevant_missing' && !resolvedStudyId && !resolvedPmid && !resolvedDoi) {
      setFlagError('Selecciona un artículo de la lista o introduce su PMID/DOI.');
      return;
    }

    const structuredComment = `[Artículo: ${reasonMeta.label}]${
      flagComment.trim() ? ` ${flagComment.trim()}` : ''
    }`;

    setFlagSubmitting(true);
    setFlagError(null);
    setFlagSavedMsg(null);

    try {
      const res = await fetch('/api/beta/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          searchId,
          targetType: 'study',
          ...(resolvedStudyId ? { studyId: resolvedStudyId } : {}),
          ...(resolvedPmid ? { pmid: resolvedPmid } : {}),
          ...(resolvedDoi ? { doi: resolvedDoi } : {}),
          rating: 'issue_reported',
          category: reasonMeta.category,
          comment: structuredComment,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setFlagError(data.error ?? 'No se pudo registrar el aviso sobre el artículo.');
        return;
      }

      setFlagSavedMsg(
        `Aviso registrado (${reasonMeta.label})${
          resolvedPmid ? ` · PMID ${resolvedPmid}` : resolvedDoi ? ` · DOI ${resolvedDoi}` : ''
        }.`
      );
      setFlagComment('');
      setManualPmid('');
      setManualDoi('');
      onClearFlaggedStudy();
    } catch {
      setFlagError('Error de red al señalar el artículo.');
    } finally {
      setFlagSubmitting(false);
    }
  };

  return (
    <section
      aria-label="Valoración opcional de la búsqueda"
      className="rounded-lg border border-slate-200 bg-white px-4 py-3"
    >
      <div className="flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <MessageSquarePlus className="size-3.5 text-[#0F5E59]" />
            <span className="text-xs font-medium text-slate-800">
              Valoración rápida (opcional)
            </span>
          </div>

          <button
            type="button"
            onClick={() => {
              if (studyPanelOpen) {
                setStudyPanelManualOpen(false);
                onClearFlaggedStudy();
              } else {
                setStudyPanelManualOpen(true);
              }
              setFlagError(null);
            }}
            className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900"
          >
            <Flag className="size-3 text-[#0F5E59]" />
            {studyPanelOpen
              ? 'Ocultar aviso de artículo'
              : 'Señalar un artículo concreto'}
          </button>
        </div>

        <form
          onSubmit={handleSubmitGeneral}
          className="flex flex-col gap-2 lg:flex-row lg:items-center"
        >
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setRating('helpful');
                setGeneralError(null);
                setGeneralSavedMsg(null);
              }}
              className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                rating === 'helpful'
                  ? 'border-[#0F5E59] bg-[#0F5E59]/10 text-[#0B4A46]'
                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <ThumbsUp className="size-3" />
              Búsqueda útil
            </button>

            <button
              type="button"
              onClick={() => {
                setRating('partially_helpful');
                setGeneralError(null);
                setGeneralSavedMsg(null);
              }}
              className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                rating === 'partially_helpful'
                  ? 'border-amber-500 bg-amber-50 text-amber-900'
                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
              }`}
            >
              Parcialmente útil
            </button>

            <button
              type="button"
              onClick={() => {
                setRating('not_helpful');
                setGeneralError(null);
                setGeneralSavedMsg(null);
              }}
              className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                rating === 'not_helpful'
                  ? 'border-rose-500 bg-rose-50 text-rose-900'
                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <ThumbsDown className="size-3" />
              Poco útil
            </button>
          </div>

          <div className="flex min-w-0 flex-1 items-center gap-2">
            <Input
              type="text"
              value={problemNote}
              onChange={(e) => setProblemNote(e.target.value)}
              placeholder="¿Has encontrado algún problema?"
              aria-label="¿Has encontrado algún problema?"
              maxLength={2000}
              className="h-8 min-w-0 flex-1 border-slate-200 text-xs placeholder:text-slate-400"
            />
            <Button
              type="submit"
              size="xs"
              variant="outline"
              disabled={generalSubmitting}
              className="h-8 border-slate-300 px-3 text-xs text-slate-700 hover:bg-slate-100"
            >
              {generalSubmitting ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Send className="size-3.5 text-[#0F5E59]" />
              )}
              Enviar
            </Button>
          </div>
        </form>

        {generalError && (
          <p className="flex items-center gap-1.5 text-[11px] text-rose-700">
            <AlertTriangle className="size-3 shrink-0" />
            {generalError}
          </p>
        )}
        {generalSavedMsg && (
          <p className="flex items-center gap-1.5 text-[11px] text-emerald-700">
            <CheckCircle2 className="size-3 shrink-0" />
            {generalSavedMsg}
          </p>
        )}

        {studyPanelOpen && (
          <form
            onSubmit={handleSubmitStudyFlag}
            className="mt-1 flex flex-col gap-2.5 rounded-md border border-slate-200 bg-slate-50/70 p-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-slate-800">
                Señalar artículo concreto
              </span>
              {flaggedStudy && (
                <button
                  type="button"
                  onClick={onClearFlaggedStudy}
                  className="text-[11px] text-slate-500 hover:text-slate-800"
                >
                  Cambiar artículo
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div className="flex min-w-0 flex-col gap-1">
                <label
                  htmlFor="beta-flag-reason"
                  className="text-[11px] font-medium text-slate-600"
                >
                  Motivo
                </label>
                <select
                  id="beta-flag-reason"
                  value={flagReason}
                  onChange={(e) =>
                    setFlagReason(e.target.value as StudyFlagReasonKey)
                  }
                  className="h-8 w-full min-w-0 max-w-full overflow-hidden text-ellipsis whitespace-nowrap rounded-md border border-slate-200 bg-white px-2 text-xs text-slate-800"
                >
                  {STUDY_FLAG_REASONS.map((r) => (
                    <option key={r.key} value={r.key}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </div>

              {flagReason !== 'relevant_missing' ? (
                <div className="flex min-w-0 flex-col gap-1">
                  <label
                    htmlFor="beta-flag-study"
                    className="text-[11px] font-medium text-slate-600"
                  >
                    Artículo recuperado
                  </label>
                  <select
                    id="beta-flag-study"
                    value={activeStudy?.id ?? ''}
                    onChange={(e) => {
                      onClearFlaggedStudy();
                      setSelectedStudyId(e.target.value);
                    }}
                    className="h-8 w-full min-w-0 max-w-full overflow-hidden text-ellipsis whitespace-nowrap rounded-md border border-slate-200 bg-white px-2 text-xs text-slate-800"
                  >
                    <option value="">Selecciona un artículo...</option>
                    {studies.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.title.length > 52 ? `${s.title.slice(0, 49)}...` : s.title}
                        {s.pmid ? ` (PMID ${s.pmid})` : s.doi ? ` (DOI ${s.doi})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="beta-missing-pmid"
                      className="text-[11px] font-medium text-slate-600"
                    >
                      PMID (si se conoce)
                    </label>
                    <Input
                      id="beta-missing-pmid"
                      type="text"
                      value={manualPmid}
                      onChange={(e) => setManualPmid(e.target.value)}
                      placeholder="Ej. 38123456"
                      className="h-8 bg-white text-xs"
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="beta-missing-doi"
                      className="text-[11px] font-medium text-slate-600"
                    >
                      DOI (si se conoce)
                    </label>
                    <Input
                      id="beta-missing-doi"
                      type="text"
                      value={manualDoi}
                      onChange={(e) => setManualDoi(e.target.value)}
                      placeholder="Ej. 10.1000/..."
                      className="h-8 bg-white text-xs"
                    />
                  </div>
                </div>
              )}
            </div>

            {activeStudy && flagReason !== 'relevant_missing' && (
              <p className="text-[11px] text-slate-500">
                Seleccionado:{' '}
                <span className="font-medium text-slate-700">
                  {activeStudy.title}
                </span>
                {activeStudy.pmid ? ` · PMID ${activeStudy.pmid}` : ''}
                {activeStudy.doi ? ` · DOI ${activeStudy.doi}` : ''}
              </p>
            )}

            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <Input
                type="text"
                value={flagComment}
                onChange={(e) => setFlagComment(e.target.value)}
                placeholder="Detalle opcional sobre este artículo"
                maxLength={1800}
                className="h-8 min-w-0 flex-1 bg-white text-xs"
              />
              <Button
                type="submit"
                size="xs"
                disabled={flagSubmitting}
                className="h-8 bg-[#0F5E59] px-3 text-xs text-white hover:bg-[#0B4A46]"
              >
                {flagSubmitting ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Flag className="size-3.5" />
                )}
                Guardar aviso
              </Button>
            </div>

            {flagError && (
              <p className="flex items-center gap-1.5 text-[11px] text-rose-700">
                <AlertTriangle className="size-3 shrink-0" />
                {flagError}
              </p>
            )}
          </form>
        )}

        {flagSavedMsg && (
          <p className="flex items-center gap-1.5 text-[11px] text-emerald-700">
            <CheckCircle2 className="size-3 shrink-0" />
            {flagSavedMsg}
          </p>
        )}
      </div>
    </section>
  );
}
