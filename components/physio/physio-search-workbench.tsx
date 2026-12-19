'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet';
import { AuthSheet } from '@/components/physio/auth-sheet';
import { BetaFeedbackBar } from '@/components/physio/beta-feedback-bar';
import { BetaPrivacyNotice } from '@/components/physio/beta-privacy-notice';
import { ClinicalSynthesisPanel } from '@/components/physio/clinical-synthesis-panel';
import { ExportSessionBar } from '@/components/physio/export-session-bar';
import { HistorySidebar } from '@/components/physio/history-sidebar';
import { SearchFiltersBar } from '@/components/physio/search-filters-bar';
import { SearchStrategyPanel } from '@/components/physio/search-strategy-panel';
import { StudyCard } from '@/components/physio/study-card';
import { StudyDetailDrawer } from '@/components/physio/study-detail-drawer';
import type {
  SavedSessionDetail,
  SavedSessionSummary,
} from '@/lib/persistence/types';
import { createSupabaseBrowserClient } from '@/lib/supabase/client';
import { performClientSignOut } from '@/lib/supabase/sign-out';
import type {
  SynthesisResponsePayload,
  TraceableClaim,
} from '@/lib/synthesis/schema';
import type {
  FullTextSection,
  NormalizedStudy,
  SearchFilters,
  SearchResponsePayload,
} from '@/lib/types';
import {
  Activity,
  AlertTriangle,
  BookmarkCheck,
  BookmarkPlus,
  ClipboardCheck,
  History,
  Loader2,
  LogIn,
  LogOut,
  Microscope,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  UserCheck,
} from 'lucide-react';

interface PhysioSearchWorkbenchProps {
  supabaseConfigured: boolean;
  canAccessValidation?: boolean;
  canAccessBetaAdmin?: boolean;
  closedBetaEnabled?: boolean;
}

const EXAMPLE_QUERIES = [
  'Ejercicio excéntrico frente a ondas de choque en tendinopatía rotuliana',
  'Terapia manual y ejercicio terapéutico en dolor lumbar crónico',
  'Punción seca en dolor miofascial cervical',
  'Entrenamiento neuromuscular en reconstrucción del ligamento cruzado anterior',
];

const INITIAL_FILTERS: SearchFilters = {
  studyTypes: [],
  yearFrom: undefined,
  yearTo: undefined,
  openAccessOnly: false,
};

export function SynthesizableStudiesNotice({
  synthesizableCount,
  metadataCount,
}: {
  synthesizableCount: number;
  metadataCount: number;
}) {
  return (
    <p className="text-xs text-slate-600">
      {synthesizableCount > 0 ? (
        <>
          Sintetizables:{' '}
          <strong className="font-semibold tabular-nums text-slate-900">
            {synthesizableCount > 15
              ? 'top 15 estudios elegibles por relevancia'
              : `${synthesizableCount} ${synthesizableCount === 1 ? 'estudio' : 'estudios'} elegibles por relevancia`}
          </strong>{' '}
          {synthesizableCount > 15 ? (
            <>
              (de{' '}
              <span className="tabular-nums font-medium text-slate-800">
                {synthesizableCount}
              </span>{' '}
              con abstract; se excluyen protocolos y registros solo metadatos
              {metadataCount > 0 ? ` [${metadataCount}]` : ''})
            </>
          ) : (
            <>
              (top 15 máx.; se excluyen protocolos y registros solo metadatos
              {metadataCount > 0 ? ` [${metadataCount}]` : ''})
            </>
          )}
        </>
      ) : (
        'Sin abstracts disponibles para sintetizar.'
      )}
    </p>
  );
}

export function PhysioSearchWorkbench({
  supabaseConfigured,
  canAccessValidation = true,
  canAccessBetaAdmin = false,
  closedBetaEnabled = true,
}: PhysioSearchWorkbenchProps) {
  const router = useRouter();
  const [question, setQuestion] = useState('');
  const [filters, setFilters] = useState<SearchFilters>(INITIAL_FILTERS);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<SearchResponsePayload | null>(null);

  // Fase 2: síntesis clínica y trazabilidad
  const [synthesisLoading, setSynthesisLoading] = useState(false);
  const [synthesisError, setSynthesisError] = useState<string | null>(null);
  const [synthesis, setSynthesis] = useState<SynthesisResponsePayload | null>(
    null
  );
  const [selectedClaimId, setSelectedClaimId] = useState<string | null>(null);
  const [focusedStudyId, setFocusedStudyId] = useState<string | null>(null);

  // Fase 3: ficha clínica detallada y texto completo bajo demanda
  const [detailStudyId, setDetailStudyId] = useState<string | null>(null);
  const [fullTextByStudyId, setFullTextByStudyId] = useState<
    Record<string, FullTextSection[]>
  >({});

  // Fase 4: Supabase Auth e historial persistente
  const [authOpen, setAuthOpen] = useState(false);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [historySessions, setHistorySessions] = useState<SavedSessionSummary[]>(
    []
  );
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [loadingSessionId, setLoadingSessionId] = useState<string | null>(null);
  const [savingSession, setSavingSession] = useState(false);
  const [persistenceMessage, setPersistenceMessage] = useState<string | null>(
    null
  );
  const [historySheetOpen, setHistorySheetOpen] = useState(false);
  const [flaggedStudyForFeedback, setFlaggedStudyForFeedback] =
    useState<NormalizedStudy | null>(null);

  const loadHistory = useCallback(async () => {
    if (!supabaseConfigured) return;
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const res = await fetch('/api/sessions', { cache: 'no-store' });
      if (!res.ok) {
        if (res.status === 401) {
          setHistorySessions([]);
        } else {
          setHistoryError('No se pudo cargar tu historial clínico guardado.');
        }
        return;
      }
      const data = (await res.json()) as { sessions?: SavedSessionSummary[] };
      setHistorySessions(data.sessions ?? []);
    } catch {
      setHistoryError('Error de red al consultar las sesiones guardadas.');
    } finally {
      setHistoryLoading(false);
    }
  }, [supabaseConfigured]);

  const clearClinicalClientState = useCallback(() => {
    setUserEmail(null);
    setAuthOpen(false);
    setQuestion('');
    setFilters(INITIAL_FILTERS);
    setLoading(false);
    setError(null);
    setResult(null);
    setSynthesisLoading(false);
    setSynthesisError(null);
    setSynthesis(null);
    setSelectedClaimId(null);
    setFocusedStudyId(null);
    setDetailStudyId(null);
    setFullTextByStudyId({});
    setHistorySessions([]);
    setHistoryLoading(false);
    setHistoryError(null);
    setActiveSessionId(null);
    setLoadingSessionId(null);
    setSavingSession(false);
    setPersistenceMessage(null);
    setHistorySheetOpen(false);
    setFlaggedStudyForFeedback(null);
  }, []);

  useEffect(() => {
    if (!supabaseConfigured) return;

    const supabase = createSupabaseBrowserClient();
    let mounted = true;

    void supabase.auth.getUser().then(({ data }) => {
      if (!mounted) return;
      const email = data.user?.email ?? null;
      setUserEmail(email);
      if (email) {
        void loadHistory();
      }
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT') {
        clearClinicalClientState();
        return;
      }
      const email = session?.user?.email ?? null;
      setUserEmail(email);
      if (email) {
        void loadHistory();
      } else {
        setHistorySessions([]);
        setActiveSessionId(null);
      }
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, [supabaseConfigured, loadHistory, clearClinicalClientState]);

  const handleSignOut = async () => {
    if (!supabaseConfigured) return;
    const supabase = createSupabaseBrowserClient();
    const signOutResult = await performClientSignOut({
      supabase,
      router,
      onCleared: clearClinicalClientState,
    });
    if (!signOutResult.ok) {
      setError(
        signOutResult.errorMessage ??
          'No se pudo cerrar la sesión en este momento. Inténtalo de nuevo.'
      );
    }
  };

  const runSearch = async (
    targetQuestion: string,
    targetFilters: SearchFilters
  ) => {
    const trimmed = targetQuestion.trim();
    if (trimmed.length < 3) {
      setError('Escribe una pregunta clínica de al menos 3 caracteres.');
      return;
    }

    setLoading(true);
    setError(null);
    setSynthesis(null);
    setSynthesisError(null);
    setSelectedClaimId(null);
    setFocusedStudyId(null);
    setDetailStudyId(null);
    setFullTextByStudyId({});
    setActiveSessionId(null);
    setPersistenceMessage(null);
    setFlaggedStudyForFeedback(null);

    try {
      const response = await fetch('/api/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: trimmed,
          filters: targetFilters,
        }),
      });

      const data = (await response.json()) as
        | SearchResponsePayload
        | { error?: string };

      if (!response.ok) {
        const message =
          'error' in data && data.error
            ? data.error
            : 'Error al consultar las bases científicas.';
        setError(message);
        return;
      }

      setResult(data as SearchResponsePayload);
    } catch {
      setError(
        'No se pudo completar la petición de búsqueda. Comprueba tu conexión e inténtalo de nuevo.'
      );
    } finally {
      setLoading(false);
    }
  };

  const runSynthesis = async () => {
    if (!result || result.studies.length === 0 || !result.searchId) return;

    setSynthesisLoading(true);
    setSynthesisError(null);
    setSelectedClaimId(null);
    setFocusedStudyId(null);
    setPersistenceMessage(null);

    try {
      const response = await fetch('/api/synthesize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          searchId: result.searchId,
        }),
      });

      const data = (await response.json()) as
        | SynthesisResponsePayload
        | { error?: string; code?: string };

      if (!response.ok) {
        const message =
          'error' in data && data.error
            ? data.error
            : 'Error al generar la síntesis clínica.';
        setSynthesisError(message);
        return;
      }

      setSynthesis(data as SynthesisResponsePayload);
    } catch {
      setSynthesisError(
        'No se pudo conectar con el servicio de síntesis. Inténtalo de nuevo.'
      );
    } finally {
      setSynthesisLoading(false);
    }
  };

  const handleSaveSession = async () => {
    if (!result || !result.searchId) return;
    if (!supabaseConfigured || !userEmail) {
      setAuthOpen(true);
      return;
    }

    setSavingSession(true);
    setPersistenceMessage(null);

    try {
      const endpoint = activeSessionId
        ? `/api/sessions/${activeSessionId}`
        : '/api/sessions';
      const method = activeSessionId ? 'PATCH' : 'POST';

      const res = await fetch(endpoint, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          searchId: result.searchId,
        }),
      });

      const data = (await res.json()) as {
        session?: SavedSessionSummary;
        error?: string;
      };

      if (!res.ok || !data.session) {
        setPersistenceMessage(
          data.error ?? 'No se pudo guardar la consulta en Supabase.'
        );
        return;
      }

      setActiveSessionId(data.session.id);
      setPersistenceMessage(
        activeSessionId
          ? 'Sesión actualizada en tu historial.'
          : 'Consulta guardada en tu historial clínico.'
      );
      await loadHistory();
    } catch {
      setPersistenceMessage(
        'Error de red al guardar la sesión en Supabase.'
      );
    } finally {
      setSavingSession(false);
    }
  };

  const handleSelectSavedSession = async (sessionId: string) => {
    setLoadingSessionId(sessionId);
    setError(null);
    setSynthesisError(null);
    setPersistenceMessage(null);

    try {
      const res = await fetch(`/api/sessions/${sessionId}`, {
        cache: 'no-store',
      });
      const data = (await res.json()) as {
        session?: SavedSessionDetail;
        error?: string;
      };

      if (!res.ok || !data.session) {
        setError(data.error ?? 'No se pudo abrir la sesión guardada.');
        return;
      }

      const detail = data.session;
      setQuestion(detail.searchResult.strategy.originalQuestion);
      setFilters(detail.searchResult.strategy.appliedFilters);
      setResult(detail.searchResult);
      setSynthesis(detail.synthesis);
      setFullTextByStudyId(detail.fullTextByStudyId);
      setActiveSessionId(detail.id);
      setSelectedClaimId(null);
      setFocusedStudyId(null);
      setDetailStudyId(null);
      setHistorySheetOpen(false);
    } catch {
      setError('Error al recuperar la sesión del historial.');
    } finally {
      setLoadingSessionId(null);
    }
  };

  const handleDeleteSavedSession = async (sessionId: string) => {
    try {
      setHistoryError(null);
      const res = await fetch(`/api/sessions/${sessionId}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setHistoryError(data.error ?? 'No se pudo eliminar la consulta guardada.');
        return;
      }

      setHistorySessions((prev) => prev.filter((s) => s.id !== sessionId));
      if (activeSessionId === sessionId) {
        setActiveSessionId(null);
        setPersistenceMessage(null);
      }
    } catch {
      setHistoryError('Error de red al eliminar la consulta guardada.');
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void runSearch(question, filters);
  };

  const handleExampleClick = (example: string) => {
    setQuestion(example);
    void runSearch(example, filters);
  };

  const handleFiltersChange = (nextFilters: SearchFilters) => {
    setFilters(nextFilters);
    if (question.trim().length >= 3 && result !== null) {
      void runSearch(question, nextFilters);
    }
  };

  const handleSelectClaim = (claim: TraceableClaim | null) => {
    setSelectedClaimId(claim ? claim.claim_id : null);
    setFocusedStudyId(null);
  };

  const handleJumpToStudy = (studyId: string, claim: TraceableClaim) => {
    setSelectedClaimId(claim.claim_id);
    setFocusedStudyId(studyId);
    const el = document.getElementById(`study-${studyId}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  const handleOpenDetail = (study: NormalizedStudy) => {
    setDetailStudyId(study.id);
  };

  const handleFullTextLoaded = (
    studyId: string,
    sections: FullTextSection[]
  ) => {
    setFullTextByStudyId((prev) => ({
      ...prev,
      [studyId]: sections,
    }));
    setResult((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        studies: prev.studies.map((s) =>
          s.id === studyId ? { ...s, consultationScope: 'full_text_open' } : s
        ),
      };
    });
  };

  const oaCount =
    result?.studies.filter(
      (s) => s.availabilityStatus === 'open_access_full_text'
    ).length ?? 0;
  const abstractCount =
    result?.studies.filter(
      (s) => s.availabilityStatus === 'abstract_available'
    ).length ?? 0;
  const metadataCount =
    result?.studies.filter((s) => s.availabilityStatus === 'metadata_only')
      .length ?? 0;
  const synthesizableCount =
    result?.studies.filter((s) => s.hasAbstract).length ?? 0;

  const citationNumberByStudyId = new Map(
    (synthesis?.study_citations ?? []).map((c) => [c.studyId, c.citationNumber])
  );

  const selectedClaim =
    synthesis?.claims.find((c) => c.claim_id === selectedClaimId) ?? null;

  const detailStudy =
    result?.studies.find((s) => s.id === detailStudyId) ?? null;

  return (
    <div className="flex min-h-screen flex-col">
      {/* Cabecera */}
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex w-full max-w-[1480px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <div className="flex size-9 items-center justify-center rounded-lg bg-[#0F5E59] text-white">
              <Activity className="size-4.5" />
            </div>
            <div>
              <h1 className="text-base font-semibold tracking-tight text-slate-900">
                PhysioResearch
              </h1>
              <p className="text-xs text-slate-500">
                Evidencia clínica verificable en fisioterapia
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canAccessBetaAdmin && (
              <Button
                nativeButton={false}
                variant="ghost"
                size="sm"
                className="text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                render={<Link href="/beta-admin" />}
              >
                <ShieldCheck className="size-3.5 text-[#0F5E59]" />
                Beta Admin
              </Button>
            )}

            {canAccessValidation && (
              <Button
                nativeButton={false}
                variant="ghost"
                size="sm"
                className="text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                render={<Link href="/validation" />}
              >
                <ClipboardCheck className="size-3.5 text-[#0F5E59]" />
                Validación
              </Button>
            )}

            {/* Historial móvil / tablet */}
            <div className="xl:hidden">
              <Sheet open={historySheetOpen} onOpenChange={setHistorySheetOpen}>
                <SheetTrigger
                  render={
                    <Button
                      variant="outline"
                      size="sm"
                      className="border-slate-200 text-xs text-slate-700"
                    />
                  }
                >
                  <History className="size-3.5 text-[#0F5E59]" />
                  Historial
                </SheetTrigger>
                <SheetContent
                  side="left"
                  className="w-full overflow-y-auto sm:max-w-sm"
                >
                  <SheetHeader className="pb-2">
                    <SheetTitle>Historial clínico</SheetTitle>
                  </SheetHeader>
                  <div className="px-4 pb-6">
                    <HistorySidebar
                      supabaseConfigured={supabaseConfigured}
                      userEmail={userEmail}
                      sessions={historySessions}
                      loading={historyLoading}
                      error={historyError}
                      activeSessionId={activeSessionId}
                      loadingSessionId={loadingSessionId}
                      onSelectSession={(id) => void handleSelectSavedSession(id)}
                      onDeleteSession={(id) => void handleDeleteSavedSession(id)}
                      onOpenAuth={() => {
                        setHistorySheetOpen(false);
                        setAuthOpen(true);
                      }}
                    />
                  </div>
                </SheetContent>
              </Sheet>
            </div>

            {userEmail ? (
              <div className="flex items-center gap-1.5">
                <Badge
                  variant="outline"
                  title={userEmail}
                  className="max-w-[190px] truncate border-slate-200 bg-slate-50 text-slate-700 text-xs sm:max-w-[240px]"
                >
                  <UserCheck className="size-3.5 shrink-0 text-[#0F5E59]" />
                  <span className="truncate">{userEmail}</span>
                </Badge>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => void handleSignOut()}
                  className="text-xs text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                >
                  <LogOut className="size-3.5" />
                  Salir
                </Button>
              </div>
            ) : (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setAuthOpen(true)}
                className="border-slate-200 text-xs text-slate-700"
              >
                <LogIn className="size-3.5 text-[#0F5E59]" />
                Iniciar sesión
              </Button>
            )}
          </div>
        </div>
      </header>

      {/* Contenido principal */}
      <main className="mx-auto flex w-full max-w-[1480px] flex-1 flex-col gap-5 px-4 py-5 sm:px-6 lg:px-8">
        {/* Bloque de búsqueda y filtros */}
        <section aria-label="Búsqueda clínica" className="flex flex-col gap-2.5">
          <form onSubmit={handleSubmit} className="flex flex-col gap-2 sm:flex-row">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-slate-400" />
              <Input
                type="text"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder="Formula tu pregunta clínica (ej. ¿Es efectivo el ejercicio excéntrico en tendinopatía rotuliana?)"
                aria-label="Pregunta clínica en lenguaje natural"
                className="h-11 rounded-lg border-slate-300 bg-white pl-10 pr-4 text-sm text-slate-900 placeholder:text-slate-400 focus-visible:border-[#0F5E59] focus-visible:ring-[#0F5E59]/20"
              />
            </div>

            <Button
              type="submit"
              disabled={loading}
              className="h-11 rounded-lg bg-[#0F5E59] px-5 text-sm font-medium text-white hover:bg-[#0B4A46]"
            >
              {loading ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  Buscando...
                </>
              ) : (
                <>
                  <Search className="size-4" />
                  Buscar evidencia
                </>
              )}
            </Button>
          </form>

          {/* Consultas de ejemplo */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-0.5 text-[11px] font-medium text-slate-500">
              Ejemplos:
            </span>
            {EXAMPLE_QUERIES.map((example) => (
              <button
                key={example}
                type="button"
                disabled={loading}
                onClick={() => handleExampleClick(example)}
                className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] text-slate-600 transition-colors hover:border-[#0F5E59]/40 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-50"
              >
                {example}
              </button>
            ))}
          </div>

          <SearchFiltersBar
            filters={filters}
            onChange={handleFiltersChange}
            disabled={loading}
          />

          <BetaPrivacyNotice compact />
        </section>

        {/* Mensaje de error de búsqueda */}
        {error && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-lg border border-rose-200 border-l-2 border-l-rose-600 bg-white p-3.5 text-sm text-rose-900"
          >
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-rose-700" />
            <p>{error}</p>
          </div>
        )}

        {/* Layout 3 columnas en xl: Historial | Resultados+Síntesis | Estrategia */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 xl:grid-cols-[260px_minmax(0,1fr)_310px]">
          {/* Sidebar izquierda de historial en escritorio xl */}
          <aside
            aria-label="Historial de consultas clínicas"
            className="hidden xl:block"
          >
            <div className="sticky top-6">
              <HistorySidebar
                supabaseConfigured={supabaseConfigured}
                userEmail={userEmail}
                sessions={historySessions}
                loading={historyLoading}
                error={historyError}
                activeSessionId={activeSessionId}
                loadingSessionId={loadingSessionId}
                onSelectSession={(id) => void handleSelectSavedSession(id)}
                onDeleteSession={(id) => void handleDeleteSavedSession(id)}
                onOpenAuth={() => setAuthOpen(true)}
              />
            </div>
          </aside>

          {/* Columna central de síntesis y resultados */}
          <section
            aria-label="Síntesis clínica y resultados científicos"
            className="flex min-w-0 flex-col gap-4 lg:col-span-8 xl:col-span-1"
          >
            {/* Aviso permanente de rol profesional */}
            <div className="flex items-start gap-2.5 rounded-lg border border-slate-200 border-l-2 border-l-[#0F5E59] bg-white px-3.5 py-2.5 text-[12px] leading-relaxed text-slate-600">
              <ShieldAlert className="mt-0.5 size-3.5 shrink-0 text-[#0F5E59]" />
              <p>
                <strong className="font-medium text-slate-800">
                  Uso profesional y académico:
                </strong>{' '}
                PhysioResearch facilita la búsqueda en fuentes abiertas y la
                lectura crítica trazable, pero{' '}
                <strong className="font-medium text-slate-800">
                  no sustituye el juicio clínico del fisioterapeuta
                </strong>{' '}
                ni emite recomendaciones diagnósticas o terapéuticas autónomas.
              </p>
            </div>
            {/* Barra resumen + guardar + exportar + síntesis */}
            {result && !loading && (
              <div className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-white px-4 py-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-semibold tabular-nums text-slate-900">
                      {result.studies.length} estudios únicos
                    </span>
                    <span className="text-slate-300" aria-hidden="true">
                      |
                    </span>
                    <span className="inline-flex items-center rounded border border-emerald-200/80 bg-emerald-50/50 px-2 py-0.5 text-[11px] font-medium tabular-nums text-emerald-800">
                      {oaCount} texto completo OA
                    </span>
                    <span className="inline-flex items-center rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium tabular-nums text-slate-700">
                      {abstractCount} abstract disponible
                    </span>
                    {metadataCount > 0 && (
                      <span className="inline-flex items-center rounded border border-amber-200/80 bg-amber-50/50 px-2 py-0.5 text-[11px] font-medium tabular-nums text-amber-800">
                        {metadataCount} solo metadatos
                      </span>
                    )}
                  </div>

                  {/* Desplegable móvil para ver la estrategia */}
                  <div className="lg:hidden">
                    <Sheet>
                      <SheetTrigger
                        render={
                          <Button
                            variant="outline"
                            size="sm"
                            className="border-slate-200 text-xs text-slate-700"
                          />
                        }
                      >
                        <Microscope className="size-3.5 text-[#0F5E59]" />
                        Ver estrategia
                      </SheetTrigger>
                      <SheetContent
                        side="right"
                        className="w-full overflow-y-auto sm:max-w-md"
                      >
                        <SheetHeader className="pb-2">
                          <SheetTitle>Estrategia de búsqueda</SheetTitle>
                        </SheetHeader>
                        <div className="px-4 pb-6">
                          <SearchStrategyPanel
                            strategy={result.strategy}
                            audit={result.audit}
                          />
                        </div>
                      </SheetContent>
                    </Sheet>
                  </div>
                </div>

                {/* Acciones de Síntesis + Guardado + Exportación */}
                {result.studies.length > 0 && (
                  <div className="flex flex-col gap-2.5 border-t border-slate-100 pt-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <SynthesizableStudiesNotice
                        synthesizableCount={synthesizableCount}
                        metadataCount={metadataCount}
                      />

                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={savingSession}
                          onClick={() => void handleSaveSession()}
                          className="border-slate-200 text-xs text-slate-700"
                        >
                          {savingSession ? (
                            <Loader2 className="size-3.5 animate-spin" />
                          ) : activeSessionId ? (
                            <BookmarkCheck className="size-3.5 text-emerald-700" />
                          ) : (
                            <BookmarkPlus className="size-3.5 text-[#0F5E59]" />
                          )}
                          {activeSessionId
                            ? 'Actualizar guardada'
                            : 'Guardar consulta'}
                        </Button>

                        <Button
                          type="button"
                          size="sm"
                          disabled={synthesisLoading || synthesizableCount === 0}
                          onClick={() => void runSynthesis()}
                          className="bg-slate-900 text-xs text-white hover:bg-slate-800"
                        >
                          {synthesisLoading ? (
                            <>
                              <Loader2 className="size-3.5 animate-spin" />
                              Sintetizando...
                            </>
                          ) : (
                            <>
                              <Sparkles className="size-3.5" />
                              {synthesis
                                ? 'Regenerar síntesis'
                                : 'Generar síntesis clínica'}
                            </>
                          )}
                        </Button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2">
                      <ExportSessionBar
                        searchResult={result}
                        synthesis={synthesis}
                      />
                      {persistenceMessage && (
                        <span className="text-[11px] font-medium text-[#0F5E59]">
                          {persistenceMessage}
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Feedback opcional y discreto tras la búsqueda (sin interrumpir) */}
            {result && !loading && result.searchId && (
              <div id="beta-feedback-section">
                <BetaFeedbackBar
                  key={result.searchId}
                  searchId={result.searchId}
                  studies={result.studies}
                  supabaseConfigured={supabaseConfigured}
                  isAuthenticated={Boolean(userEmail)}
                  flaggedStudy={flaggedStudyForFeedback}
                  onClearFlaggedStudy={() => setFlaggedStudyForFeedback(null)}
                  onRequireAuth={() => setAuthOpen(true)}
                />
              </div>
            )}

            {/* Error al generar síntesis */}
            {synthesisError && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-lg border border-amber-200 border-l-2 border-l-amber-600 bg-white p-3.5 text-xs leading-relaxed text-amber-950"
              >
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-700" />
                <div>
                  <p className="font-semibold">
                    No se pudo generar la síntesis clínica
                  </p>
                  <p className="mt-0.5 text-slate-700">{synthesisError}</p>
                </div>
              </div>
            )}

            {/* Skeleton mientras genera Gemini */}
            {synthesisLoading && (
              <div className="animate-pulse rounded-lg border border-slate-200 bg-white p-5">
                <div className="mb-4 h-5 w-1/3 rounded bg-slate-200" />
                <div className="flex flex-col gap-2.5">
                  <div className="h-16 rounded-md bg-slate-100" />
                  <div className="h-16 rounded-md bg-slate-100" />
                  <div className="h-16 rounded-md bg-slate-100" />
                  <div className="h-16 rounded-md bg-slate-100" />
                </div>
              </div>
            )}

            {/* Bloque de Síntesis ARRIBA de los artículos */}
            {synthesis && !synthesisLoading && (
              <ClinicalSynthesisPanel
                synthesis={synthesis}
                selectedClaimId={selectedClaimId}
                onSelectClaim={handleSelectClaim}
                onJumpToStudy={handleJumpToStudy}
              />
            )}

            {/* Estado cargando búsqueda */}
            {loading && (
              <div className="flex flex-col gap-3">
                {[1, 2, 3].map((n) => (
                  <div
                    key={n}
                    className="h-40 animate-pulse rounded-lg border border-slate-200 bg-white p-5"
                  >
                    <div className="mb-3 h-4 w-1/3 rounded bg-slate-200" />
                    <div className="mb-2 h-5 w-4/5 rounded bg-slate-200" />
                    <div className="mb-4 h-3 w-1/2 rounded bg-slate-100" />
                    <div className="h-9 w-full rounded bg-slate-100" />
                  </div>
                ))}
              </div>
            )}

            {/* Estado inicial */}
            {!loading && !result && !error && (
              <div className="flex flex-col items-center justify-center rounded-lg border border-slate-200 bg-white px-6 py-12 text-center">
                <div className="mb-3 flex size-11 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-[#0F5E59]">
                  <Microscope className="size-5" />
                </div>
                <h2 className="text-base font-semibold tracking-tight text-slate-900">
                  Consulta la literatura científica en fisioterapia
                </h2>
                <p className="mt-1.5 max-w-lg text-xs leading-relaxed text-slate-600">
                  Formula tu duda clínica en español o inglés (población,
                  intervención y comparador) o abre una consulta guardada en tu
                  historial.
                </p>

                <div className="mt-6 grid w-full max-w-2xl grid-cols-1 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-slate-50/50 text-left sm:grid-cols-3 sm:divide-x sm:divide-y-0">
                  <div className="p-3.5">
                    <p className="text-xs font-semibold text-slate-900">
                      1. Busca en fuentes abiertas
                    </p>
                    <p className="mt-1 text-[11px] leading-relaxed text-slate-600">
                      Consulta PubMed, Europe PMC y OpenAlex y filtra por
                      diseño, años o texto abierto.
                    </p>
                  </div>
                  <div className="p-3.5">
                    <p className="text-xs font-semibold text-slate-900">
                      2. Contrasta la síntesis
                    </p>
                    <p className="mt-1 text-[11px] leading-relaxed text-slate-600">
                      Distingue consenso, lagunas, discrepancias y cifras bajo
                      citas verificables [N].
                    </p>
                  </div>
                  <div className="p-3.5">
                    <p className="text-xs font-semibold text-slate-900">
                      3. Revisa la ficha original
                    </p>
                    <p className="mt-1 text-[11px] leading-relaxed text-slate-600">
                      Comprueba abstract o texto completo OA, limitaciones y
                      criterios metodológicos.
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* Sin resultados */}
            {!loading && result && result.studies.length === 0 && (
              <div className="rounded-lg border border-slate-200 bg-white p-8 text-center">
                <h2 className="text-sm font-semibold text-slate-900">
                  No se encontraron estudios con estos criterios
                </h2>
                <p className="mt-1.5 text-xs text-slate-600">
                  Prueba a relajar los filtros de tipo de estudio, ampliar el
                  rango de años o desactivar &ldquo;Solo acceso abierto&rdquo;.
                </p>
              </div>
            )}

            {/* Lista de tarjetas de estudios */}
            {!loading &&
              result &&
              result.studies.map((study) => {
                const isSupporting = selectedClaim
                  ? selectedClaim.supporting_study_ids.includes(study.id)
                  : false;
                const isContradicting = selectedClaim
                  ? selectedClaim.contradicting_study_ids.includes(study.id)
                  : false;
                const traceabilityRole = isSupporting
                  ? 'supporting'
                  : isContradicting
                    ? 'contradicting'
                    : null;

                return (
                  <StudyCard
                    key={study.id}
                    study={study}
                    citationNumber={citationNumberByStudyId.get(study.id)}
                    traceabilityRole={traceabilityRole}
                    activeClaimId={selectedClaim?.claim_id ?? null}
                    isDimmed={
                      selectedClaim !== null && traceabilityRole === null
                    }
                    isFocused={focusedStudyId === study.id}
                    onOpenDetail={handleOpenDetail}
                    onFlagStudy={
                      result.searchId
                        ? (s) => {
                            setFlaggedStudyForFeedback(s);
                            document
                              .getElementById('beta-feedback-section')
                              ?.scrollIntoView({
                                behavior: 'smooth',
                                block: 'center',
                              });
                          }
                        : undefined
                    }
                  />
                );
              })}
          </section>

          {/* Panel lateral fijo en escritorio */}
          <aside
            aria-label="Estrategia de búsqueda utilizada"
            className="hidden lg:col-span-4 lg:block xl:col-span-1"
          >
            <div className="sticky top-6">
              <SearchStrategyPanel
                strategy={result?.strategy ?? null}
                audit={result?.audit ?? null}
              />
            </div>
          </aside>
        </div>
      </main>

      {/* Drawer de Ficha Clínica Detallada (Fase 3) */}
      <StudyDetailDrawer
        key={detailStudy?.id ?? 'empty'}
        searchId={result?.searchId}
        study={detailStudy}
        open={detailStudy !== null}
        onOpenChange={(open) => {
          if (!open) setDetailStudyId(null);
        }}
        fullTextSections={
          detailStudy ? (fullTextByStudyId[detailStudy.id] ?? []) : []
        }
        onFullTextLoaded={handleFullTextLoaded}
      />

      {/* Drawer de Autenticación (Fase 4) */}
      <AuthSheet
        open={authOpen}
        onOpenChange={setAuthOpen}
        supabaseConfigured={supabaseConfigured}
        closedBetaEnabled={closedBetaEnabled}
        onAuthenticated={() => void loadHistory()}
      />
    </div>
  );
}
