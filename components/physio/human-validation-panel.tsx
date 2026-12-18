'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { AuthSheet } from '@/components/physio/auth-sheet';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { createSupabaseBrowserClient } from '@/lib/supabase/client';
import { performClientSignOut } from '@/lib/supabase/sign-out';
import type { FullTextProvenance } from '@/lib/types';
import type { ValidationCaseReport } from '@/lib/validation/evaluator';
import {
  buildDefaultRubricDimensions,
  computeValidationProgress,
  formatHumanReviewsAsJson,
  formatHumanReviewsAsMarkdown,
  getErrorSeverityLabel,
  getValidationErrorLabel,
  HUMAN_RUBRIC_DIMENSIONS,
  normalizeWorkflowReviewState,
  RUBRIC_RATING_SCALE,
  VALIDATION_ERROR_SEVERITIES,
  VALIDATION_ERROR_TYPES,
  type ErrorSeverity,
  type HumanReviewStatus,
  type PersistedHumanReview,
  type RubricDimensionKey,
  type RubricDimensionReview,
  type RubricRating,
  type ValidationErrorTag,
  type ValidationErrorType,
} from '@/lib/validation/human-review';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Download,
  ExternalLink,
  History,
  Loader2,
  LogIn,
  LogOut,
  Plus,
  Save,
  ShieldAlert,
  Trash2,
  UserCheck,
} from 'lucide-react';

interface HumanValidationPanelProps {
  supabaseConfigured: boolean;
  closedBetaEnabled?: boolean;
}

function getStatusBadge(status: HumanReviewStatus) {
  switch (status) {
    case 'approved':
      return {
        label: 'Revisado · Aprobada',
        className: 'border-emerald-200 bg-emerald-50 text-emerald-800',
      };
    case 'needs_corrections':
      return {
        label: 'Revisado · Necesita correcciones',
        className: 'border-rose-200 bg-rose-50 text-rose-800',
      };
    case 'reviewed':
      return {
        label: 'Revisado',
        className: 'border-emerald-200 bg-emerald-50 text-emerald-800',
      };
    case 'in_progress':
      return {
        label: 'En revisión',
        className: 'border-sky-200 bg-sky-50 text-sky-800',
      };
    case 'pending':
    case 'pending_human_review':
      return {
        label: 'Pendiente de revisión',
        className: 'border-amber-200 bg-amber-50 text-amber-800',
      };
  }
}

function getSeverityBadgeClass(severity: ErrorSeverity = 'moderate'): string {
  switch (severity) {
    case 'critical':
      return 'border-red-400 bg-red-100 text-red-950 font-semibold';
    case 'high':
      return 'border-rose-300 bg-rose-100 text-rose-900';
    case 'moderate':
      return 'border-amber-300 bg-amber-50 text-amber-900';
    case 'low':
      return 'border-slate-300 bg-white text-slate-700';
  }
}

function triggerFileDownload(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

function getOaProvenanceBadge(prov?: FullTextProvenance): {
  label: string;
  className: string;
} | null {
  if (!prov) return null;
  const sourceLabel =
    prov.source === 'ncbi_pmc'
      ? 'NCBI PMC'
      : prov.source === 'europe_pmc'
        ? 'Europe PMC'
        : 'sin fuente';
  switch (prov.status) {
    case 'full_text_open':
      return {
        label: `OA abierto (${sourceLabel}${prov.pmcid ? ` · ${prov.pmcid}` : ''}${prov.cacheHit ? ' · caché' : ''})`,
        className: 'border-emerald-200 bg-emerald-50 text-emerald-800',
      };
    case 'full_text_partial':
      return {
        label: `OA parcial (${sourceLabel}${prov.pmcid ? ` · ${prov.pmcid}` : ''})`,
        className: 'border-teal-200 bg-teal-50 text-teal-800',
      };
    case 'not_accessible':
      return {
        label: `OA no accesible${prov.pmcid ? ` (${prov.pmcid})` : ''}`,
        className: 'border-slate-300 bg-slate-100 text-slate-700',
      };
    case 'retrieval_failed':
      return {
        label: `Fallo transitorio OA${prov.pmcid ? ` (${prov.pmcid})` : ''}`,
        className: 'border-amber-300 bg-amber-50 text-amber-900',
      };
  }
}

export function HumanValidationPanel({
  supabaseConfigured,
  closedBetaEnabled = true,
}: HumanValidationPanelProps) {
  const router = useRouter();
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [authOpen, setAuthOpen] = useState(false);

  const [benchmarkVersion, setBenchmarkVersion] = useState('phase6_1');
  const [sourceFile, setSourceFile] = useState<string | null>(null);
  const [cases, setCases] = useState<ValidationCaseReport[]>([]);
  const [reviewsByCaseId, setReviewsByCaseId] = useState<
    Record<string, PersistedHumanReview>
  >({});

  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [selectedCaseId, setSelectedCaseId] = useState<string>('Q01');
  const [highlightedClaimId, setHighlightedClaimId] = useState<string | null>(
    null
  );
  const [autoChecksOpen, setAutoChecksOpen] = useState(false);

  // Estado editable del formulario para el caso activo
  const [reviewStatus, setReviewStatus] =
    useState<HumanReviewStatus>('pending_human_review');
  const [rubricDimensions, setRubricDimensions] = useState<
    RubricDimensionReview[]
  >(buildDefaultRubricDimensions());
  const [errorTags, setErrorTags] = useState<ValidationErrorTag[]>([]);
  const [reviewerNotes, setReviewerNotes] = useState('');
  const [correctionRecommendation, setCorrectionRecommendation] = useState('');

  // Campos para añadir nueva etiqueta de error
  const [newErrorType, setNewErrorType] =
    useState<ValidationErrorType>('cita_inexistente');
  const [newErrorSeverity, setNewErrorSeverity] =
    useState<ErrorSeverity>('moderate');
  const [newErrorDetail, setNewErrorDetail] = useState('');
  const [newErrorRecommendation, setNewErrorRecommendation] = useState('');
  const [newErrorClaimId, setNewErrorClaimId] = useState('');
  const [newErrorStudyId, setNewErrorStudyId] = useState('');

  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const hydrateDraftFromReview = useCallback(
    (caseId: string, reviewMap: Record<string, PersistedHumanReview>) => {
      const existing = reviewMap[caseId];
      if (!existing) {
        setReviewStatus('pending_human_review');
        setRubricDimensions(buildDefaultRubricDimensions());
        setErrorTags([]);
        setReviewerNotes('');
        setCorrectionRecommendation('');
        return;
      }

      setReviewStatus(existing.reviewStatus);
      const byKey = new Map(
        existing.rubricDimensions.map((d) => [d.dimension, d])
      );
      setRubricDimensions(
        HUMAN_RUBRIC_DIMENSIONS.map(
          (def) =>
            byKey.get(def.key) ?? {
              dimension: def.key,
              rating: null,
              comment: '',
            }
        )
      );
      setErrorTags(
        (existing.errorTags ?? []).map((tag) => ({
          ...tag,
          severity: tag.severity ?? 'moderate',
        }))
      );
      setReviewerNotes(existing.reviewerNotes ?? '');
      setCorrectionRecommendation(existing.correctionRecommendation ?? '');
    },
    []
  );

  const loadValidationWorkspace = useCallback(async () => {
    if (!supabaseConfigured) return;
    setLoading(true);
    setLoadError(null);

    try {
      const [casesRes, reviewsRes] = await Promise.all([
        fetch('/api/validation/cases'),
        fetch('/api/validation/reviews'),
      ]);

      if (casesRes.status === 401 || reviewsRes.status === 401) {
        setCases([]);
        setReviewsByCaseId({});
        return;
      }

      const casesData = (await casesRes.json()) as {
        benchmarkVersion?: string;
        sourceFile?: string | null;
        cases?: ValidationCaseReport[];
        error?: string;
      };
      const reviewsData = (await reviewsRes.json()) as {
        reviews?: PersistedHumanReview[];
        error?: string;
      };

      if (!casesRes.ok || !casesData.cases) {
        setLoadError(casesData.error ?? 'No se pudieron cargar los casos.');
        return;
      }

      if (!reviewsRes.ok) {
        setLoadError(
          reviewsData.error ?? 'No se pudieron cargar las revisiones.'
        );
        return;
      }

      const version = casesData.benchmarkVersion ?? 'phase6_1';
      setBenchmarkVersion(version);
      setSourceFile(casesData.sourceFile ?? null);
      setCases(casesData.cases);

      const map: Record<string, PersistedHumanReview> = {};
      for (const rev of reviewsData.reviews ?? []) {
        if (rev.benchmarkVersion === version) {
          map[rev.caseId] = rev;
        }
      }
      setReviewsByCaseId(map);

      const firstCaseId = casesData.cases[0]?.questionId ?? 'Q01';
      setSelectedCaseId((prev) =>
        casesData.cases!.some((c) => c.questionId === prev) ? prev : firstCaseId
      );
      hydrateDraftFromReview(
        casesData.cases.some((c) => c.questionId === selectedCaseId)
          ? selectedCaseId
          : firstCaseId,
        map
      );
    } catch {
      setLoadError('Error de conexión al cargar el panel de validación.');
    } finally {
      setLoading(false);
    }
  }, [hydrateDraftFromReview, selectedCaseId, supabaseConfigured]);

  const clearValidationClientState = useCallback(() => {
    setUserEmail(null);
    setAuthOpen(false);
    setBenchmarkVersion('phase6_1');
    setSourceFile(null);
    setCases([]);
    setReviewsByCaseId({});
    setLoading(false);
    setLoadError(null);
    setSelectedCaseId('Q01');
    setHighlightedClaimId(null);
    setAutoChecksOpen(false);
    setReviewStatus('pending_human_review');
    setRubricDimensions(buildDefaultRubricDimensions());
    setErrorTags([]);
    setReviewerNotes('');
    setCorrectionRecommendation('');
    setNewErrorType('cita_inexistente');
    setNewErrorSeverity('moderate');
    setNewErrorDetail('');
    setNewErrorRecommendation('');
    setNewErrorClaimId('');
    setNewErrorStudyId('');
    setSaving(false);
    setSaveMessage(null);
    setSaveError(null);
  }, []);

  useEffect(() => {
    if (!supabaseConfigured) return;
    const supabase = createSupabaseBrowserClient();

    supabase.auth.getUser().then(({ data }) => {
      const email = data.user?.email ?? null;
      setUserEmail(email);
      if (email) {
        void loadValidationWorkspace();
      }
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT') {
        clearValidationClientState();
        return;
      }
      const email = session?.user?.email ?? null;
      setUserEmail(email);
      if (email) {
        void loadValidationWorkspace();
      } else {
        setCases([]);
        setReviewsByCaseId({});
      }
    });

    return () => subscription.unsubscribe();
  }, [loadValidationWorkspace, supabaseConfigured, clearValidationClientState]);

  const handleSelectCase = (caseId: string) => {
    setSelectedCaseId(caseId);
    setHighlightedClaimId(null);
    setSaveMessage(null);
    setSaveError(null);
    hydrateDraftFromReview(caseId, reviewsByCaseId);
  };

  const handleSignOut = async () => {
    if (!supabaseConfigured) return;
    const supabase = createSupabaseBrowserClient();
    const signOutResult = await performClientSignOut({
      supabase,
      router,
      onCleared: clearValidationClientState,
    });
    if (!signOutResult.ok) {
      setLoadError(
        signOutResult.errorMessage ??
          'No se pudo cerrar la sesión en este momento. Inténtalo de nuevo.'
      );
    }
  };

  const updateDimensionRating = (
    key: RubricDimensionKey,
    rating: RubricRating
  ) => {
    setRubricDimensions((prev) =>
      prev.map((d) => (d.dimension === key ? { ...d, rating } : d))
    );
  };

  const updateDimensionComment = (key: RubricDimensionKey, comment: string) => {
    setRubricDimensions((prev) =>
      prev.map((d) => (d.dimension === key ? { ...d, comment } : d))
    );
  };

  const handleAddErrorTag = () => {
    if (!newErrorDetail.trim()) return;
    setErrorTags((prev) => [
      ...prev,
      {
        errorType: newErrorType,
        severity: newErrorSeverity,
        detail: newErrorDetail.trim(),
        ...(newErrorRecommendation.trim()
          ? { recommendation: newErrorRecommendation.trim() }
          : {}),
        ...(newErrorClaimId.trim() ? { claimId: newErrorClaimId.trim() } : {}),
        ...(newErrorStudyId.trim() ? { studyId: newErrorStudyId.trim() } : {}),
      },
    ]);
    setNewErrorDetail('');
    setNewErrorRecommendation('');
    setNewErrorClaimId('');
    setNewErrorStudyId('');
  };

  const handleRemoveErrorTag = (idx: number) => {
    setErrorTags((prev) => prev.filter((_, i) => i !== idx));
  };

  const activeCase =
    cases.find((c) => c.questionId === selectedCaseId) ?? cases[0] ?? null;

  const persistedReviewsList = Object.values(reviewsByCaseId);
  const progressSummary = computeValidationProgress(
    cases.map((c) => c.questionId),
    persistedReviewsList
  );

  const handleExportJson = () => {
    if (persistedReviewsList.length === 0) return;
    const json = formatHumanReviewsAsJson(persistedReviewsList, progressSummary);
    triggerFileDownload(
      `physioresearch-human-validation-${benchmarkVersion}.json`,
      json,
      'application/json;charset=utf-8'
    );
  };

  const handleExportMarkdown = () => {
    if (persistedReviewsList.length === 0) return;
    const md = formatHumanReviewsAsMarkdown(persistedReviewsList, progressSummary);
    triggerFileDownload(
      `physioresearch-human-validation-${benchmarkVersion}.md`,
      md,
      'text/markdown;charset=utf-8'
    );
  };

  const handleSaveReview = async () => {
    if (!activeCase || !userEmail) return;

    if (
      normalizeWorkflowReviewState(reviewStatus) === 'reviewed' &&
      rubricDimensions.some((d) => d.rating === null)
    ) {
      setSaveError(
        'Para guardar un caso como revisado, debes puntuar las 6 dimensiones clínicas (o guárdalo como "En revisión").'
      );
      return;
    }

    setSaving(true);
    setSaveMessage(null);
    setSaveError(null);

    try {
      const res = await fetch('/api/validation/reviews', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          caseId: activeCase.questionId,
          benchmarkVersion,
          originalQuestion: activeCase.originalQuestion,
          reviewStatus,
          rubricDimensions,
          errorTags,
          reviewerNotes,
          correctionRecommendation,
        }),
      });

      const data = (await res.json()) as {
        review?: PersistedHumanReview;
        error?: string;
      };

      if (!res.ok || !data.review) {
        setSaveError(data.error ?? 'No se pudo guardar la revisión.');
        return;
      }

      setReviewsByCaseId((prev) => ({
        ...prev,
        [data.review!.caseId]: data.review!,
      }));
      setSaveMessage(
        `Revisión de ${data.review.caseId} guardada por ${data.review.reviewerEmail ?? 'revisor autenticado'}.`
      );
    } catch {
      setSaveError('Error de red al guardar la revisión en Supabase.');
    } finally {
      setSaving(false);
    }
  };

  const highlightedClaim =
    activeCase?.claimReferences.find(
      (c) => c.claimId === highlightedClaimId
    ) ?? null;

  const highlightedStudyIds = new Set(
    highlightedClaim
      ? [
          ...highlightedClaim.supportingStudies,
          ...highlightedClaim.contradictingStudies,
        ]
      : []
  );

  const persistedReview = activeCase
    ? reviewsByCaseId[activeCase.questionId]
    : undefined;

  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex w-full max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-teal-700 text-white shadow-xs">
              <ClipboardCheck className="size-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg font-semibold tracking-tight text-slate-900">
                  Validación Clínica Humana
                </h1>
                <Badge
                  variant="outline"
                  className="h-auto max-w-full whitespace-normal border-amber-300 bg-amber-50 text-left text-amber-900 text-[11px] leading-tight"
                >
                  Revisión metodológica y clínica · {benchmarkVersion}
                </Badge>
              </div>
              <p className="text-xs text-slate-500">
                Auditoría humana separada de los controles automáticos (sin
                autocertificación de IA)
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              nativeButton={false}
              variant="outline"
              size="sm"
              className="text-xs"
              render={<Link href="/" />}
            >
              <ArrowLeft className="size-3.5" />
              Volver al buscador
            </Button>

            {userEmail ? (
              <>
                <Badge
                  variant="outline"
                  title={userEmail}
                  className="max-w-[190px] truncate border-emerald-200 bg-emerald-50 text-emerald-900 text-xs sm:max-w-[260px]"
                >
                  <UserCheck className="size-3.5 shrink-0" />
                  <span className="truncate">{userEmail}</span>
                </Badge>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => void handleSignOut()}
                  className="text-xs text-slate-600"
                >
                  <LogOut className="size-3.5" />
                  Salir
                </Button>
              </>
            ) : (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setAuthOpen(true)}
                className="text-xs"
              >
                <LogIn className="size-3.5 text-teal-700" />
                Iniciar sesión
              </Button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-5 px-4 py-6 sm:px-6">
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50/90 p-3.5 text-xs leading-relaxed text-amber-950">
          <ShieldAlert className="mt-0.5 size-4 shrink-0 text-amber-700" />
          <div>
            <p className="font-semibold">
              Principio de separación evaluación automática vs. validación clínica
            </p>
            <p className="mt-0.5">
              Los controles automáticos comprueban cobertura léxica y
              trazabilidad estructural de identificadores, pero{' '}
              <strong>
                nunca certifican precisión factual ni validez clínica
              </strong>
              . Ninguna puntuación agregada sustituye la revisión crítica de
              un fisioterapeuta/metodólogo.
              {sourceFile ? ` · Fuente cargada: ${sourceFile}` : ''}
            </p>
          </div>
        </div>

        {!supabaseConfigured ? (
          <Card className="border-amber-200 bg-white">
            <CardContent className="p-6 text-sm text-slate-700">
              Supabase no está configurado en el servidor. Configura{' '}
              <code>NEXT_PUBLIC_SUPABASE_URL</code> y{' '}
              <code>NEXT_PUBLIC_SUPABASE_ANON_KEY</code> para habilitar la
              autenticación de revisores y la persistencia de evaluaciones.
            </CardContent>
          </Card>
        ) : !userEmail ? (
          <Card className="border-slate-200 bg-white">
            <CardContent className="flex flex-col items-center justify-center gap-3 p-10 text-center">
              <Activity className="size-8 text-teal-700" />
              <h2 className="text-base font-semibold text-slate-900">
                Acceso autenticado obligatorio para revisores clínicos
              </h2>
              <p className="max-w-md text-xs leading-relaxed text-slate-600">
                Las evaluaciones humanas conservan la identidad del revisor, el
                registro de cambios y los errores detectados mediante políticas
                RLS en Supabase.
              </p>
              <Button
                type="button"
                onClick={() => setAuthOpen(true)}
                className="bg-teal-700 text-white hover:bg-teal-800 text-xs"
              >
                <LogIn className="size-3.5" />
                Iniciar sesión como revisor
              </Button>
            </CardContent>
          </Card>
        ) : loading ? (
          <div className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white p-12 text-xs text-slate-600">
            <Loader2 className="size-4 animate-spin text-teal-700" />
            Cargando casos del benchmark y revisiones guardadas...
          </div>
        ) : loadError ? (
          <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-800">
            {loadError}
          </div>
        ) : (
          <>
            {/* Resumen de progreso derivado únicamente de revisiones guardadas en Supabase */}
            <Card className="border-slate-200 bg-white shadow-xs">
              <CardHeader className="pb-2">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <CardTitle className="text-sm font-semibold text-slate-900">
                      Progreso de Validación Clínica ({progressSummary.progressPercent}% revisado)
                    </CardTitle>
                    <p className="text-[11px] text-slate-500">
                      Calculado exclusivamente a partir de revisiones humanas
                      guardadas en Supabase (los casos abiertos sin guardar no
                      se contabilizan).
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      disabled={persistedReviewsList.length === 0}
                      onClick={handleExportJson}
                      className="text-xs"
                    >
                      <Download className="size-3.5" />
                      Exportar JSON ({persistedReviewsList.length})
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      disabled={persistedReviewsList.length === 0}
                      onClick={handleExportMarkdown}
                      className="text-xs"
                    >
                      <Download className="size-3.5" />
                      Exportar Markdown ({persistedReviewsList.length})
                    </Button>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="flex flex-col gap-3 pt-1">
                <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                  <div
                    className="h-full rounded-full bg-teal-600 transition-all"
                    style={{ width: `${progressSummary.progressPercent}%` }}
                  />
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-6">
                  <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                    <span className="text-[10px] text-slate-500">Total casos</span>
                    <p className="text-base font-semibold text-slate-900">
                      {progressSummary.totalCases}
                    </p>
                  </div>
                  <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2">
                    <span className="text-[10px] text-amber-800">Pendientes</span>
                    <p className="text-base font-semibold text-amber-950">
                      {progressSummary.pendingReview}
                    </p>
                  </div>
                  <div className="rounded-lg border border-sky-200 bg-sky-50/70 px-3 py-2">
                    <span className="text-[10px] text-sky-800">En revisión</span>
                    <p className="text-base font-semibold text-sky-950">
                      {progressSummary.inProgress}
                    </p>
                  </div>
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2">
                    <span className="text-[10px] text-emerald-800">Revisados</span>
                    <p className="text-base font-semibold text-emerald-950">
                      {progressSummary.reviewed}
                    </p>
                  </div>
                  <div className="rounded-lg border border-red-200 bg-red-50/70 px-3 py-2">
                    <span className="text-[10px] text-red-800">Errores críticos</span>
                    <p className="text-base font-semibold text-red-950">
                      {progressSummary.casesWithCriticalErrors}
                    </p>
                  </div>
                  <div className="rounded-lg border border-teal-200 bg-teal-50/60 px-3 py-2">
                    <span className="text-[10px] text-teal-800">Progreso</span>
                    <p className="text-base font-semibold text-teal-950">
                      {progressSummary.progressPercent}%
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Lista de las 20 preguntas */}
            <aside className="lg:col-span-4 xl:col-span-3">
              <Card className="border-slate-200 bg-white">
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-semibold text-slate-900">
                    Preguntas del benchmark ({cases.length})
                  </CardTitle>
                </CardHeader>
                <CardContent className="flex max-h-[75vh] flex-col gap-2 overflow-y-auto p-3 pt-0">
                  {cases.map((item) => {
                    const rev = reviewsByCaseId[item.questionId];
                    const status: HumanReviewStatus =
                      rev?.reviewStatus ?? 'pending_human_review';
                    const badge = getStatusBadge(status);
                    const hasCritical = Boolean(
                      rev?.errorTags.some(
                        (e) => (e.severity ?? 'moderate') === 'critical'
                      )
                    );
                    const isSelected =
                      activeCase?.questionId === item.questionId;

                    return (
                      <button
                        key={item.questionId}
                        type="button"
                        onClick={() => handleSelectCase(item.questionId)}
                        className={`flex flex-col gap-1 rounded-lg border p-2.5 text-left transition ${
                          isSelected
                            ? 'border-teal-600 bg-teal-50/60 ring-1 ring-teal-500'
                            : 'border-slate-200 bg-white hover:border-slate-300'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-xs font-semibold text-slate-900">
                            {item.questionId} · {item.area}
                          </span>
                          <Badge
                            variant="outline"
                            className={`text-[10px] ${badge.className}`}
                          >
                            {badge.label}
                          </Badge>
                        </div>
                        <p className="line-clamp-2 text-[11px] text-slate-600">
                          {item.originalQuestion}
                        </p>
                        <div className="flex flex-wrap items-center gap-2 text-[10px] text-slate-500">
                          <span>
                            {item.retrievedStudiesSummary.length} estudios top
                          </span>
                          <span>·</span>
                          <span>{item.claimReferences.length} claims</span>
                          {rev && rev.errorTags.length > 0 && (
                            <span
                              className={`font-medium ${
                                hasCritical ? 'text-red-800' : 'text-rose-700'
                              }`}
                            >
                              · {rev.errorTags.length} errores
                              {hasCritical ? ' (crítico)' : ''}
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </CardContent>
              </Card>
            </aside>

            {/* Área principal de inspección y evaluación */}
            {activeCase && (
              <div className="flex min-w-0 flex-col gap-5 lg:col-span-8 xl:col-span-9">
                {/* 1. Pregunta y estrategia */}
                <Card className="border-slate-200 bg-white">
                  <CardHeader className="pb-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Badge
                        variant="outline"
                        className="border-teal-200 bg-teal-50 text-teal-900 text-xs"
                      >
                        {activeCase.questionId} · {activeCase.area}
                      </Badge>
                      <Badge
                        variant="outline"
                        className={getStatusBadge(reviewStatus).className}
                      >
                        Estado revisor: {getStatusBadge(reviewStatus).label}
                      </Badge>
                    </div>
                    <CardTitle className="pt-1 text-base font-semibold text-slate-900">
                      {activeCase.originalQuestion}
                    </CardTitle>
                  </CardHeader>

                  <CardContent className="flex flex-col gap-3 text-xs">
                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-[11px]">
                      <div>
                        <span className="font-semibold text-slate-800">
                          Modo de construcción:{' '}
                        </span>
                        <span className="font-mono text-slate-700">
                          {activeCase.searchStrategy.queryBuilderMode ??
                            'no registrado'}
                        </span>
                        {activeCase.searchStrategy.relaxedFallbackApplied && (
                          <Badge
                            variant="outline"
                            className="ml-2 border-amber-300 bg-amber-50 text-amber-900 text-[10px]"
                          >
                            Reparación/Relajación aplicada
                          </Badge>
                        )}
                      </div>
                      {activeCase.searchStrategy.englishQuery && (
                        <div className="mt-1">
                          <span className="font-semibold text-slate-800">
                            Consulta inglesa:{' '}
                          </span>
                          <span className="font-mono text-slate-700">
                            {activeCase.searchStrategy.englishQuery}
                          </span>
                        </div>
                      )}
                      {activeCase.searchStrategy.meshTerms.length > 0 && (
                        <div className="mt-1">
                          <span className="font-semibold text-slate-800">
                            MeSH:{' '}
                          </span>
                          <span className="text-slate-700">
                            {activeCase.searchStrategy.meshTerms.join(', ')}
                          </span>
                        </div>
                      )}
                      <div className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-3">
                        {activeCase.sourcesConsulted.map((src) => (
                          <div
                            key={src.source}
                            className="rounded border border-slate-200 bg-white px-2 py-1 text-[10px]"
                          >
                            <strong>{src.source}:</strong> {src.status} (
                            {src.fetchedCount}/{src.totalFound}, {src.durationMs} ms)
                          </div>
                        ))}
                      </div>
                      <div className="mt-2 rounded border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[10px] text-amber-950">
                        <strong>Limitaciones identificadas:</strong>{' '}
                        {activeCase.detectedLimitations.length > 0
                          ? activeCase.detectedLimitations.join(' | ')
                          : 'Ninguna limitación estructural automática registrada; verificar lagunas clínicas manualmente.'}
                      </div>

                      {/* Estado de recuperación Open Access */}
                      {activeCase.phase61Metrics?.fullText && (
                        <div className="mt-2 rounded border border-teal-200 bg-teal-50/50 px-2.5 py-2 text-[10px] text-slate-800">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-teal-950">
                              Estado de recuperación Open Access (JATS):
                            </span>
                            <Badge
                              variant="outline"
                              className={
                                activeCase.phase61Metrics.fullText.isAbstractOnlySynthesis
                                  ? 'border-amber-300 bg-amber-50 text-amber-900 text-[10px]'
                                  : 'border-emerald-300 bg-emerald-50 text-emerald-900 text-[10px]'
                              }
                            >
                              {activeCase.phase61Metrics.fullText.isAbstractOnlySynthesis
                                ? 'Síntesis solo con abstracts'
                                : `Síntesis enriquecida con texto completo (${activeCase.phase61Metrics.fullText.integratedInSynthesisCount ?? 0} estudios)`}
                            </Badge>
                          </div>
                          <div className="mt-1.5 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                            <div>
                              Candidatos OA / intentados:{' '}
                              <strong>
                                {activeCase.phase61Metrics.fullText.openAccessDetectedCount ?? 0} /{' '}
                                {activeCase.phase61Metrics.fullText.attemptedCount ?? 0}
                              </strong>
                            </div>
                            <div>
                              Abiertos recuperados:{' '}
                              <strong>
                                {activeCase.phase61Metrics.fullText.succeededOpenCount ?? 0}
                              </strong>{' '}
                              (Europe PMC:{' '}
                              {activeCase.phase61Metrics.fullText.recoveredEuropePmcCount ?? 0} · NCBI:{' '}
                              {activeCase.phase61Metrics.fullText.recoveredNcbiFallbackCount ?? 0})
                            </div>
                            <div>
                              No accesibles / fallos:{' '}
                              <strong>
                                {activeCase.phase61Metrics.fullText.notAccessibleCount ?? 0}
                              </strong>{' '}
                              / <strong>{activeCase.phase61Metrics.fullText.failedCount ?? 0}</strong>
                            </div>
                            <div>
                              Integrados / caché:{' '}
                              <strong>
                                {activeCase.phase61Metrics.fullText.integratedInSynthesisCount ?? 0}
                              </strong>{' '}
                              / <strong>{activeCase.phase61Metrics.fullText.cacheHitsCount ?? 0}</strong>
                            </div>
                          </div>
                        </div>
                      )}

                      {/* Alertas de Statistical Grounding */}
                      {activeCase.phase61Metrics?.synthesis?.guardrailAudit && (() => {
                        const audit = activeCase.phase61Metrics.synthesis.guardrailAudit;
                        const claimAlertCount = audit.unverifiedStatisticalClaims ?? 0;
                        const narrativeAlertCount = audit.unverifiedNarrativeStatsCount ?? 0;
                        const downgradeCount = audit.downgradedForLowOverlap ?? 0;
                        const claimFlags = audit.unverifiedStatsFlags ?? [];
                        const narrativeFlags = audit.unverifiedNarrativeStatsFlags ?? [];
                        const hasAlerts =
                          claimAlertCount > 0 ||
                          narrativeAlertCount > 0 ||
                          downgradeCount > 0 ||
                          claimFlags.length > 0 ||
                          narrativeFlags.length > 0;

                        return (
                          <div
                            className={`mt-2 rounded border px-2.5 py-2 text-[10px] ${
                              hasAlerts
                                ? 'border-rose-300 bg-rose-50/70 text-rose-950'
                                : 'border-emerald-200 bg-emerald-50/60 text-emerald-950'
                            }`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-semibold">
                                Alertas de Statistical Grounding:
                              </span>
                              <span>
                                Claims no verificados: <strong>{claimAlertCount}</strong> · Narrativa:{' '}
                                <strong>{narrativeAlertCount}</strong> · Degradados por baja cobertura:{' '}
                                <strong>{downgradeCount}</strong>
                              </span>
                            </div>
                            {claimFlags.length > 0 && (
                              <ul className="mt-1 list-disc pl-4 text-rose-900">
                                {claimFlags.map((flag, idx) => (
                                  <li key={`claim-flag-${idx}`}>{flag}</li>
                                ))}
                              </ul>
                            )}
                            {narrativeFlags.length > 0 && (
                              <div className="mt-1.5 flex flex-col gap-1">
                                {narrativeFlags.map((flag, idx) => (
                                  <div
                                    key={`narr-flag-${idx}`}
                                    className="rounded border border-rose-200 bg-white/80 px-2 py-1 text-[10px] text-rose-950"
                                  >
                                    <div>
                                      <strong>Bloque:</strong> {flag.block} ·{' '}
                                      <strong>Acción:</strong> {flag.actionTaken}
                                    </div>
                                    <div>
                                      <strong>Detalle:</strong> {flag.reason}
                                    </div>
                                    {flag.referencedStudyIds.length > 0 && (
                                      <div className="font-mono text-[9px] text-slate-600">
                                        Estudios citados: {flag.referencedStudyIds.join(', ')}
                                      </div>
                                    )}
                                  </div>
                                ))}
                              </div>
                            )}
                            {!hasAlerts && (
                              <p className="mt-0.5 text-emerald-900">
                                Sin alertas cuantitativas pendientes de grounding en claims ni en bloques narrativos.
                              </p>
                            )}
                          </div>
                        );
                      })()}
                    </div>

                    {/* 2. Síntesis y Claims interactivos */}
                    {activeCase.synthesisResponse ? (
                      <div className="flex flex-col gap-3">
                        <h3 className="font-semibold text-slate-900">
                          Síntesis clínica generada
                        </h3>
                        <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5">
                            <h4 className="mb-1 text-[11px] font-semibold text-slate-900">
                              Qué sabemos
                            </h4>
                            <p className="text-[11px] leading-relaxed text-slate-700">
                              {activeCase.synthesisResponse.what_we_know}
                            </p>
                          </div>
                          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5">
                            <h4 className="mb-1 text-[11px] font-semibold text-slate-900">
                              Qué no sabemos / lagunas
                            </h4>
                            <p className="text-[11px] leading-relaxed text-slate-700">
                              {activeCase.synthesisResponse.what_we_do_not_know}
                            </p>
                          </div>
                          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5">
                            <h4 className="mb-1 text-[11px] font-semibold text-slate-900">
                              Resultados contradictorios
                            </h4>
                            <p className="text-[11px] leading-relaxed text-slate-700">
                              {activeCase.synthesisResponse.contradictory_results}
                            </p>
                          </div>
                          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5">
                            <h4 className="mb-1 text-[11px] font-semibold text-slate-900">
                              Significación estadística vs. relevancia clínica
                            </h4>
                            <p className="text-[11px] leading-relaxed text-slate-700">
                              {
                                activeCase.synthesisResponse
                                  .statistical_vs_clinical_relevance
                              }
                            </p>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <p className="text-xs italic text-slate-500">
                        Sin síntesis generada para este caso.
                      </p>
                    )}

                    {/* Claims */}
                    <div className="flex flex-col gap-2">
                      <h3 className="font-semibold text-slate-900">
                        Afirmaciones trazables ({activeCase.claimReferences.length})
                        <span className="ml-2 text-[11px] font-normal text-slate-500">
                          (Haz clic en una afirmación para resaltar sus
                          estudios debajo)
                        </span>
                      </h3>
                      <div className="flex flex-col gap-2">
                        {activeCase.claimReferences.map((claim) => {
                          const isActive =
                            highlightedClaimId === claim.claimId;
                          return (
                            <button
                              key={claim.claimId}
                              type="button"
                              onClick={() =>
                                setHighlightedClaimId(
                                  isActive ? null : claim.claimId
                                )
                              }
                              className={`flex flex-col gap-1 rounded-lg border p-2.5 text-left transition ${
                                isActive
                                  ? 'border-teal-600 bg-teal-50/70 ring-1 ring-teal-500'
                                  : 'border-slate-200 bg-white hover:border-slate-300'
                              }`}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-mono text-[11px] font-semibold text-slate-900">
                                  {claim.claimId} · {claim.relationship}
                                </span>
                                <Badge variant="outline" className="text-[10px]">
                                  Origen: {claim.sourceLocation}
                                </Badge>
                              </div>
                              <p className="text-xs text-slate-800">
                                {claim.claimText}
                              </p>
                              <p className="text-[10px] text-slate-600">
                                <strong>Apoyo:</strong>{' '}
                                {claim.supportingStudies.join(', ') || 'ninguno'}{' '}
                                | <strong>Contra:</strong>{' '}
                                {claim.contradictingStudies.join(', ') ||
                                  'ninguno'}
                              </p>
                              <p className="text-[10px] text-slate-500">
                                <strong>Certeza/Incertidumbre:</strong>{' '}
                                {claim.confidenceOrUncertainty}
                              </p>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Estudios utilizados en la síntesis */}
                    <div className="flex flex-col gap-2">
                      <h3 className="font-semibold text-slate-900">
                        Estudios utilizados en la síntesis (
                        {activeCase.selectedStudiesForSynthesis.length})
                      </h3>
                      <div className="flex flex-col gap-1.5">
                        {activeCase.selectedStudiesForSynthesis.map((sel) => {
                          const isLinked = highlightedStudyIds.has(sel.studyId);
                          const prov =
                            activeCase.phase61Metrics?.fullText?.provenanceByStudyId?.[
                              sel.studyId
                            ];
                          const oaBadge = getOaProvenanceBadge(prov);
                          const pmidMatch = /^pmid:(\d+)$/i.exec(sel.studyId);
                          const matchedTop =
                            activeCase.retrievedStudiesSummary.find(
                              (st) => st.id === sel.studyId
                            );
                          const externalUrl = matchedTop?.pmid
                            ? `https://pubmed.ncbi.nlm.nih.gov/${matchedTop.pmid}/`
                            : pmidMatch
                              ? `https://pubmed.ncbi.nlm.nih.gov/${pmidMatch[1]}/`
                              : matchedTop?.doi
                                ? `https://doi.org/${matchedTop.doi}`
                                : null;

                          return (
                            <div
                              key={`${sel.citationNumber}-${sel.studyId}`}
                              className={`flex flex-col gap-1 rounded-lg border p-2 text-[11px] ${
                                isLinked
                                  ? 'border-teal-600 bg-teal-50/70'
                                  : 'border-slate-200 bg-white'
                              }`}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-medium text-slate-900">
                                  [{sel.citationNumber}] {sel.title}
                                </span>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <Badge variant="outline" className="text-[10px]">
                                    {sel.consultationScope}
                                  </Badge>
                                  {oaBadge && (
                                    <Badge
                                      variant="outline"
                                      className={`text-[10px] ${oaBadge.className}`}
                                    >
                                      {oaBadge.label}
                                    </Badge>
                                  )}
                                </div>
                              </div>
                              <div className="flex flex-wrap items-center gap-2 text-[10px] text-slate-600">
                                <span className="font-mono">{sel.studyId}</span>
                                {prov?.sectionCount !== undefined &&
                                  prov.sectionCount > 0 && (
                                    <>
                                      <span>·</span>
                                      <span>
                                        {prov.sectionCount} secciones / {prov.tableCount ?? 0}{' '}
                                        tablas JATS
                                      </span>
                                    </>
                                  )}
                                {externalUrl && (
                                  <a
                                    href={externalUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-0.5 text-teal-700 hover:underline"
                                  >
                                    Abrir fuente
                                    <ExternalLink className="size-2.5" />
                                  </a>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {/* Estudios recuperados */}
                    <div className="flex flex-col gap-2">
                      <h3 className="font-semibold text-slate-900">
                        Estudios recuperados (Top{' '}
                        {activeCase.retrievedStudiesSummary.length})
                      </h3>
                      <div className="flex flex-col gap-1.5">
                        {activeCase.retrievedStudiesSummary.map((st) => {
                          const isLinked = highlightedStudyIds.has(st.id);
                          const selectedRef =
                            activeCase.selectedStudiesForSynthesis.find(
                              (sel) => sel.studyId === st.id
                            );
                          const prov =
                            activeCase.phase61Metrics?.fullText?.provenanceByStudyId?.[
                              st.id
                            ];
                          const oaBadge = getOaProvenanceBadge(prov);
                          const externalUrl = st.pmid
                            ? `https://pubmed.ncbi.nlm.nih.gov/${st.pmid}/`
                            : st.doi
                              ? `https://doi.org/${st.doi}`
                              : null;

                          return (
                            <div
                              key={st.id}
                              className={`flex flex-col gap-1 rounded-lg border p-2 text-[11px] ${
                                isLinked
                                  ? 'border-teal-600 bg-teal-50/70'
                                  : 'border-slate-200 bg-slate-50/50'
                              }`}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-medium text-slate-900">
                                  #{st.rank} {st.title}
                                </span>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {selectedRef && (
                                    <Badge
                                      variant="outline"
                                      className="border-teal-200 bg-white text-teal-800 text-[10px]"
                                    >
                                      [{selectedRef.citationNumber}] en síntesis
                                    </Badge>
                                  )}
                                  {oaBadge && (
                                    <Badge
                                      variant="outline"
                                      className={`text-[10px] ${oaBadge.className}`}
                                    >
                                      {oaBadge.label}
                                    </Badge>
                                  )}
                                  <Badge
                                    variant="outline"
                                    className="text-[10px]"
                                  >
                                    {st.consultationScope}
                                  </Badge>
                                </div>
                              </div>
                              <div className="flex flex-wrap items-center gap-2 text-[10px] text-slate-600">
                                <span>{st.design}</span>
                                <span>·</span>
                                <span>{st.year ?? 's.f.'}</span>
                                <span>·</span>
                                <span className="font-mono">{st.id}</span>
                                <span>·</span>
                                <span>{st.availability}</span>
                                {externalUrl && (
                                  <a
                                    href={externalUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-0.5 text-teal-700 hover:underline"
                                  >
                                    Abrir fuente
                                    <ExternalLink className="size-2.5" />
                                  </a>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {/* Controles automáticos estrictamente separados */}
                    <Collapsible
                      open={autoChecksOpen}
                      onOpenChange={setAutoChecksOpen}
                    >
                      <CollapsibleTrigger
                        render={
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="w-full justify-between text-xs"
                          />
                        }
                      >
                        <span>
                          Controles automáticos estructurales (solo referencia,
                          no validación clínica)
                        </span>
                        {autoChecksOpen ? (
                          <ChevronUp className="size-3.5" />
                        ) : (
                          <ChevronDown className="size-3.5" />
                        )}
                      </CollapsibleTrigger>
                      <CollapsibleContent className="mt-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-[11px]">
                        <p className="mb-2 text-amber-900">
                          {activeCase.automatedChecks.disclaimer}
                        </p>
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                          <div>
                            Relevancia léxica Top-5:{' '}
                            <strong>
                              {activeCase.automatedChecks.top5LexicalRelevancePct}
                              %
                            </strong>
                          </div>
                          <div>
                            SR/ECA/Guía Top-10:{' '}
                            <strong>
                              {activeCase.automatedChecks.top10HighHierarchyCount}
                            </strong>
                          </div>
                          <div>
                            Claims vinculados:{' '}
                            <strong>
                              {activeCase.automatedChecks
                                .allClaimsLinkedToExistingStudies
                                ? 'Sí'
                                : 'No'}
                            </strong>
                          </div>
                          <div>
                            Cero fabricaciones guardrail:{' '}
                            <strong>
                              {activeCase.automatedChecks
                                .zeroGuardrailFabrications
                                ? 'Sí'
                                : 'No'}
                            </strong>
                          </div>
                        </div>
                      </CollapsibleContent>
                    </Collapsible>
                  </CardContent>
                </Card>

                {/* 3. Formulario de Rúbrica Humana (6 dimensiones + 11 errores + historial) */}
                <Card className="border-teal-200 bg-white shadow-xs">
                  <CardHeader className="border-b border-slate-100 bg-teal-50/40 pb-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <CardTitle className="text-sm font-semibold text-slate-900">
                        Evaluación Clínica Humana (6 dimensiones · sin
                        autocertificación)
                      </CardTitle>
                      {persistedReview && (
                        <span className="text-[11px] text-slate-600">
                          Última actualización:{' '}
                          {new Date(persistedReview.updatedAt).toLocaleString(
                            'es-ES'
                          )}
                        </span>
                      )}
                    </div>
                  </CardHeader>

                  <CardContent className="flex flex-col gap-5 p-4 text-xs">
                    {/* Escala explícita de valoración */}
                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-[11px] text-slate-700">
                      <span className="font-semibold text-slate-900">
                        Escala de evaluación por dimensión (0–2):{' '}
                      </span>
                      {RUBRIC_RATING_SCALE.map((item, idx) => (
                        <span key={item.value}>
                          {idx > 0 ? ' · ' : ''}
                          <strong>{item.label}:</strong> {item.description}
                        </span>
                      ))}
                    </div>

                    {/* 6 dimensiones */}
                    <div className="flex flex-col gap-3">
                      {HUMAN_RUBRIC_DIMENSIONS.map((def) => {
                        const current = rubricDimensions.find(
                          (d) => d.dimension === def.key
                        ) ?? {
                          dimension: def.key,
                          rating: null,
                          comment: '',
                        };

                        return (
                          <div
                            key={def.key}
                            className="rounded-lg border border-slate-200 bg-slate-50/60 p-3"
                          >
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div>
                                <h4 className="font-semibold text-slate-900">
                                  {def.label}
                                </h4>
                                <p className="text-[11px] text-slate-600">
                                  {def.description}
                                </p>
                              </div>
                              <div className="flex flex-wrap gap-1.5">
                                {RUBRIC_RATING_SCALE.map((opt) => {
                                  const activeClass =
                                    opt.value === 'adecuada'
                                      ? 'border-emerald-500 bg-emerald-50 text-emerald-900'
                                      : opt.value === 'parcialmente_adecuada'
                                        ? 'border-amber-500 bg-amber-50 text-amber-900'
                                        : 'border-rose-500 bg-rose-50 text-rose-900';

                                  return (
                                    <Button
                                      key={opt.value}
                                      type="button"
                                      variant="outline"
                                      size="xs"
                                      onClick={() =>
                                        updateDimensionRating(def.key, opt.value)
                                      }
                                      className={
                                        current.rating === opt.value
                                          ? activeClass
                                          : 'bg-white text-slate-600'
                                      }
                                    >
                                      {opt.label}
                                    </Button>
                                  );
                                })}
                              </div>
                            </div>

                            <Input
                              value={current.comment}
                              onChange={(e) =>
                                updateDimensionComment(def.key, e.target.value)
                              }
                              placeholder={`Observaciones del revisor sobre ${def.label.toLowerCase()}...`}
                              className="mt-2 h-8 bg-white text-xs"
                            />
                          </div>
                        );
                      })}
                    </div>

                    <Separator />

                    {/* Clasificación de errores y severidad */}
                    <div className="flex flex-col gap-3">
                      <div>
                        <h4 className="font-semibold text-slate-900">
                          Registro de errores detectados ({VALIDATION_ERROR_TYPES.length} categorías)
                        </h4>
                        <p className="text-[11px] text-slate-500">
                          Documenta cada fallo científico o metodológico, su
                          severidad y recomendación de corrección.
                        </p>
                      </div>

                      <div className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:grid-cols-12">
                        <div className="sm:col-span-4">
                          <Select
                            value={newErrorType}
                            onValueChange={(v) =>
                              v && setNewErrorType(v as ValidationErrorType)
                            }
                          >
                            <SelectTrigger
                              aria-label="Tipo de error clínico"
                              className="h-8 bg-white text-xs"
                            >
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {VALIDATION_ERROR_TYPES.map((errDef) => (
                                <SelectItem key={errDef.key} value={errDef.key}>
                                  {errDef.label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="sm:col-span-2">
                          <Select
                            value={newErrorSeverity}
                            onValueChange={(v) =>
                              v && setNewErrorSeverity(v as ErrorSeverity)
                            }
                          >
                            <SelectTrigger
                              aria-label="Severidad del error"
                              className="h-8 bg-white text-xs"
                            >
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {VALIDATION_ERROR_SEVERITIES.map((sev) => (
                                <SelectItem key={sev.key} value={sev.key}>
                                  Severidad: {sev.label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="sm:col-span-4">
                          <Input
                            value={newErrorDetail}
                            onChange={(e) => setNewErrorDetail(e.target.value)}
                            placeholder="Detalle concreto del error..."
                            className="h-8 bg-white text-xs"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <Input
                            value={newErrorClaimId}
                            onChange={(e) => setNewErrorClaimId(e.target.value)}
                            placeholder="Claim (ej. C1)"
                            className="h-8 bg-white text-xs"
                          />
                        </div>
                        <div className="sm:col-span-4">
                          <Input
                            value={newErrorStudyId}
                            onChange={(e) => setNewErrorStudyId(e.target.value)}
                            placeholder="Estudio ID opcional (ej. pmid:12345)"
                            className="h-8 bg-white text-xs"
                          />
                        </div>
                        <div className="sm:col-span-6">
                          <Input
                            value={newErrorRecommendation}
                            onChange={(e) =>
                              setNewErrorRecommendation(e.target.value)
                            }
                            placeholder="Recomendación específica de corrección..."
                            className="h-8 bg-white text-xs"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={handleAddErrorTag}
                            disabled={!newErrorDetail.trim()}
                            className="h-8 w-full text-xs"
                          >
                            <Plus className="size-3.5" />
                            Añadir error
                          </Button>
                        </div>
                      </div>

                      {errorTags.length > 0 && (
                        <div className="flex flex-col gap-1.5">
                          {errorTags.map((tag, idx) => {
                            const sev = tag.severity ?? 'moderate';
                            return (
                              <div
                                key={`${tag.errorType}-${idx}`}
                                className="flex items-start justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50/70 px-3 py-2 text-[11px]"
                              >
                                <div className="flex flex-col gap-0.5">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <Badge
                                      variant="outline"
                                      className={`text-[10px] ${getSeverityBadgeClass(sev)}`}
                                    >
                                      {getErrorSeverityLabel(sev)}
                                    </Badge>
                                    <span className="font-semibold text-rose-900">
                                      {getValidationErrorLabel(tag.errorType)}:
                                    </span>
                                    <span className="text-slate-800">
                                      {tag.detail}
                                    </span>
                                    {tag.claimId && (
                                      <span className="font-mono text-[10px] text-slate-600">
                                        [{tag.claimId}]
                                      </span>
                                    )}
                                    {tag.studyId && (
                                      <span className="font-mono text-[10px] text-slate-600">
                                        ({tag.studyId})
                                      </span>
                                    )}
                                  </div>
                                  {tag.recommendation && (
                                    <p className="text-[10px] text-slate-700">
                                      <strong>Recomendación:</strong>{' '}
                                      {tag.recommendation}
                                    </p>
                                  )}
                                </div>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="xs"
                                  onClick={() => handleRemoveErrorTag(idx)}
                                  className="text-rose-700 hover:bg-rose-100"
                                >
                                  <Trash2 className="size-3.5" />
                                </Button>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    <Separator />

                    {/* Observaciones globales + Recomendación + Estado + Guardar */}
                    <div className="flex flex-col gap-3">
                      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                        <div>
                          <label
                            htmlFor="reviewer-notes"
                            className="mb-1 block font-semibold text-slate-900"
                          >
                            Observaciones generales del revisor
                          </label>
                          <textarea
                            id="reviewer-notes"
                            rows={3}
                            value={reviewerNotes}
                            onChange={(e) => setReviewerNotes(e.target.value)}
                            placeholder="Conclusiones metodológicas de la revisión, comparativa entre estudios pivotales o análisis crítico..."
                            className="w-full rounded-lg border border-slate-200 bg-white p-2.5 text-xs text-slate-800 focus:border-teal-600 focus:outline-none"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor="correction-recommendation"
                            className="mb-1 block font-semibold text-slate-900"
                          >
                            Recomendación de corrección
                          </label>
                          <textarea
                            id="correction-recommendation"
                            rows={3}
                            value={correctionRecommendation}
                            onChange={(e) =>
                              setCorrectionRecommendation(e.target.value)
                            }
                            placeholder="Cambios recomendados sobre la consulta, selección de estudios, claims o interpretación clínica..."
                            className="w-full rounded-lg border border-slate-200 bg-white p-2.5 text-xs text-slate-800 focus:border-teal-600 focus:outline-none"
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-slate-800">
                            Estado de revisión:
                          </span>
                          {(
                            [
                              {
                                value: 'pending_human_review',
                                label: 'Pendiente',
                              },
                              {
                                value: 'in_progress',
                                label: 'En revisión',
                              },
                              {
                                value: 'reviewed',
                                label: 'Revisado',
                              },
                              {
                                value: 'approved',
                                label: 'Revisado · Aprobada',
                              },
                              {
                                value: 'needs_corrections',
                                label: 'Revisado · Necesita correcciones',
                              },
                            ] as const
                          ).map((st) => (
                            <Button
                              key={st.value}
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => setReviewStatus(st.value)}
                              className={
                                reviewStatus === st.value
                                  ? `${getStatusBadge(st.value).className} font-semibold`
                                  : 'bg-white text-slate-600 text-xs'
                              }
                            >
                              {st.label}
                            </Button>
                          ))}
                        </div>

                        <Button
                          type="button"
                          onClick={() => void handleSaveReview()}
                          disabled={saving}
                          className="bg-teal-700 text-white hover:bg-teal-800 text-xs"
                        >
                          {saving ? (
                            <>
                              <Loader2 className="size-3.5 animate-spin" />
                              Guardando revisión...
                            </>
                          ) : (
                            <>
                              <Save className="size-3.5" />
                              Guardar revisión clínica
                            </>
                          )}
                        </Button>
                      </div>

                      {saveMessage && (
                        <div className="flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 text-[11px] text-emerald-900">
                          <CheckCircle2 className="size-3.5 shrink-0" />
                          <span>{saveMessage}</span>
                        </div>
                      )}
                      {saveError && (
                        <div className="flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 p-2.5 text-[11px] text-red-800">
                          <AlertTriangle className="size-3.5 shrink-0" />
                          <span>{saveError}</span>
                        </div>
                      )}
                    </div>

                    {/* Historial de cambios persistido */}
                    {persistedReview &&
                      persistedReview.revisionHistory.length > 0 && (
                        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                          <h4 className="mb-1.5 flex items-center gap-1.5 font-semibold text-slate-800">
                            <History className="size-3.5 text-teal-700" />
                            Historial de cambios del revisor (
                            {persistedReview.revisionHistory.length})
                          </h4>
                          <div className="flex flex-col gap-1 text-[11px] text-slate-600">
                            {persistedReview.revisionHistory
                              .slice()
                              .reverse()
                              .map((entry, idx) => (
                                <div key={`${entry.timestamp}-${idx}`}>
                                  <span className="font-mono text-[10px] text-slate-500">
                                    {new Date(entry.timestamp).toLocaleString(
                                      'es-ES'
                                    )}
                                  </span>{' '}
                                  ·{' '}
                                  <strong>
                                    {entry.reviewerEmail ?? entry.reviewerId}
                                  </strong>{' '}
                                  — {entry.summary}
                                </div>
                              ))}
                          </div>
                        </div>
                      )}
                  </CardContent>
                </Card>
              </div>
            )}
          </div>
          </>
        )}
      </main>

      <AuthSheet
        open={authOpen}
        onOpenChange={setAuthOpen}
        supabaseConfigured={supabaseConfigured}
        closedBetaEnabled={closedBetaEnabled}
        onAuthenticated={() => void loadValidationWorkspace()}
      />
    </div>
  );
}
