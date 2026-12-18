'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import type {
  BetaCorrelatedSearchHistoryItem,
  RawBetaFeedbackRow,
  RawBetaTelemetryRow,
  RawOpenAlexLogRow,
} from '@/lib/beta/admin';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  Filter,
  Loader2,
  MessageSquare,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
} from 'lucide-react';

interface BetaAdminSummary {
  searches: {
    total: number;
    success: number;
    partialError: number;
    error: number;
    avgDurationMs: number;
    avgFinalStudiesCount: number;
    bySource: Record<
      string,
      {
        calls: number;
        successes: number;
        errors: number;
        avgDurationMs: number;
        totalFetched: number;
      }
    >;
  };
  syntheses: {
    total: number;
    success: number;
    error: number;
    avgDurationMs: number;
    avgStudiesUsed: number;
    totalAbstractOnlyUsed: number;
    totalFullTextUsed: number;
  };
  openAlexFilter: {
    loggedPasses: number;
    exclusiveBeforeTotal: number;
    exclusiveKeptTotal: number;
    exclusiveDiscardedTotal: number;
    discardReasons: Record<string, number>;
  };
  feedback: {
    total: number;
    byRating: Record<string, number>;
    avgScore: number | null;
  };
  participants: Array<{
    internalUserId: string;
    actorRole: string;
    eventsCount: number;
    feedbackCount: number;
  }>;
}

interface BetaAdminApiPayload {
  summary: BetaAdminSummary;
  searchHistory: BetaCorrelatedSearchHistoryItem[];
  events: RawBetaTelemetryRow[];
  openAlexLogs: RawOpenAlexLogRow[];
  feedback: RawBetaFeedbackRow[];
  searchDetail?: {
    searchId: string;
    events: RawBetaTelemetryRow[];
    openAlexLogs: RawOpenAlexLogRow[];
    feedback: RawBetaFeedbackRow[];
  };
  error?: string;
}

interface BetaAdminDashboardProps {
  supabaseConfigured: boolean;
  hasServiceRoleKey: boolean;
}

function formatDateTime(iso: string): string {
  try {
    return new Intl.DateTimeFormat('es-ES', {
      dateStyle: 'short',
      timeStyle: 'medium',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function formatRatingLabel(rating: string | null): string {
  switch (rating) {
    case 'helpful':
      return 'Búsqueda útil';
    case 'partially_helpful':
      return 'Parcialmente útil';
    case 'not_helpful':
      return 'Poco útil';
    case 'issue_reported':
      return 'Aviso de artículo';
    default:
      return rating ?? 'Sin etiqueta';
  }
}

function statusBadgeClass(status: string): string {
  if (status === 'success') {
    return 'border-emerald-200 bg-emerald-50 text-emerald-800';
  }
  if (status === 'partial_error') {
    return 'border-amber-200 bg-amber-50 text-amber-900';
  }
  if (status === 'error') {
    return 'border-rose-200 bg-rose-50 text-rose-900';
  }
  return 'border-slate-200 bg-slate-50 text-slate-600';
}

export function BetaAdminDashboard({
  supabaseConfigured,
  hasServiceRoleKey,
}: BetaAdminDashboardProps) {
  const [data, setData] = useState<BetaAdminApiPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [actorRoleFilter, setActorRoleFilter] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [selectedSearchId, setSelectedSearchId] = useState<string | null>(null);
  const [detailData, setDetailData] = useState<{
    searchId: string;
    events: RawBetaTelemetryRow[];
    openAlexLogs: RawOpenAlexLogRow[];
    feedback: RawBetaFeedbackRow[];
  } | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [purgeOpen, setPurgeOpen] = useState(false);
  const [purgeScope, setPurgeScope] = useState<'all' | 'telemetry' | 'feedback'>(
    'all'
  );
  const [purgeConfirmText, setPurgeConfirmText] = useState('');
  const [purgeLoading, setPurgeLoading] = useState(false);
  const [purgeFeedback, setPurgeFeedback] = useState<string | null>(null);

  const fetchAdminData = useCallback(
    async (role: string, status: string): Promise<BetaAdminApiPayload | null> => {
      const params = new URLSearchParams();
      params.set('limit', '100');
      if (role) params.set('actorRole', role);
      if (status) params.set('status', status);

      const res = await fetch(`/api/beta/admin?${params.toString()}`, {
        cache: 'no-store',
      });
      const json = (await res.json()) as BetaAdminApiPayload;
      if (!res.ok) {
        throw new Error(
          json.error ?? 'No se pudieron cargar las métricas de beta.'
        );
      }
      return json;
    },
    []
  );

  const loadAdminData = useCallback(
    async (role = actorRoleFilter, status = statusFilter) => {
      setLoading(true);
      setError(null);
      try {
        const json = await fetchAdminData(role, status);
        if (json) setData(json);
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : 'Error de red al consultar /api/beta/admin.'
        );
      } finally {
        setLoading(false);
      }
    },
    [actorRoleFilter, fetchAdminData, statusFilter]
  );

  useEffect(() => {
    let active = true;
    void fetchAdminData(actorRoleFilter, statusFilter)
      .then((json) => {
        if (!active) return;
        if (json) setData(json);
        setError(null);
      })
      .catch((err) => {
        if (!active) return;
        setError(
          err instanceof Error
            ? err.message
            : 'Error de red al consultar /api/beta/admin.'
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [actorRoleFilter, fetchAdminData, statusFilter]);

  const handleInspectSearch = async (searchId: string | null) => {
    if (!searchId) return;
    setSelectedSearchId(searchId);
    setDetailLoading(true);
    try {
      const res = await fetch(
        `/api/beta/admin?searchId=${encodeURIComponent(searchId)}`,
        { cache: 'no-store' }
      );
      const json = (await res.json()) as BetaAdminApiPayload;
      if (res.ok && json.searchDetail) {
        setDetailData(json.searchDetail);
      } else {
        setDetailData({
          searchId,
          events: (data?.events ?? []).filter((e) => e.search_id === searchId),
          openAlexLogs: (data?.openAlexLogs ?? []).filter(
            (o) => o.search_id === searchId
          ),
          feedback: (data?.feedback ?? []).filter(
            (f) => f.search_id === searchId
          ),
        });
      }
    } catch {
      setDetailData(null);
    } finally {
      setDetailLoading(false);
    }
  };

  const handlePurgeRecords = async () => {
    if (purgeConfirmText.trim() !== 'DELETE_BETA_RECORDS') {
      setPurgeFeedback('Escribe exactamente DELETE_BETA_RECORDS para confirmar.');
      return;
    }

    setPurgeLoading(true);
    setPurgeFeedback(null);
    try {
      const res = await fetch('/api/beta/admin/records', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          confirm: 'DELETE_BETA_RECORDS',
          scope: purgeScope,
        }),
      });
      const json = (await res.json()) as {
        deleted?: boolean;
        error?: string;
        counts?: {
          openAlexLogs: number;
          telemetryEvents: number;
          feedback: number;
        };
      };
      if (!res.ok) {
        setPurgeFeedback(json.error ?? 'No se pudieron borrar los registros.');
        return;
      }

      setPurgeFeedback(
        `Borrado completado: ${json.counts?.telemetryEvents ?? 0} eventos, ${json.counts?.openAlexLogs ?? 0} logs OpenAlex y ${json.counts?.feedback ?? 0} valoraciones.`
      );
      setPurgeConfirmText('');
      setSelectedSearchId(null);
      setDetailData(null);
      await loadAdminData();
    } catch {
      setPurgeFeedback('Error de red al ejecutar el borrado.');
    } finally {
      setPurgeLoading(false);
    }
  };

  const totalErrors =
    (data?.summary.searches.error ?? 0) +
    (data?.summary.searches.partialError ?? 0) +
    (data?.summary.syntheses.error ?? 0);

  return (
    <div className="min-h-screen bg-[#F7F8F9] text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex w-full max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <div className="flex size-9 items-center justify-center rounded-lg bg-[#0F5E59] text-white">
              <ShieldCheck className="size-4.5" />
            </div>
            <div>
              <h1 className="text-base font-semibold tracking-tight text-slate-900">
                Beta Admin — Telemetría y Feedback (48h)
              </h1>
              <p className="text-xs text-slate-500">
                Panel privado del propietario · Sin correos, sin abstracts ni
                textos completos
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              nativeButton={false}
              variant="outline"
              size="sm"
              className="border-slate-200 text-xs"
              render={<Link href="/" />}
            >
              <ArrowLeft className="size-3.5" />
              Volver al buscador
            </Button>

            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={loading}
              onClick={() => void loadAdminData()}
              className="border-slate-200 text-xs"
            >
              <RefreshCw
                className={`size-3.5 text-[#0F5E59] ${loading ? 'animate-spin' : ''}`}
              />
              Actualizar
            </Button>

            <Button
              nativeButton={false}
              variant="outline"
              size="sm"
              className="border-slate-200 text-xs"
              render={
                <a href="/api/beta/admin/export?format=csv&dataset=events" />
              }
            >
              <Download className="size-3.5 text-[#0F5E59]" />
              CSV Eventos
            </Button>

            <Button
              nativeButton={false}
              variant="outline"
              size="sm"
              className="border-slate-200 text-xs"
              render={
                <a href="/api/beta/admin/export?format=csv&dataset=openalex" />
              }
            >
              <Download className="size-3.5 text-[#0F5E59]" />
              CSV OpenAlex
            </Button>

            <Button
              nativeButton={false}
              variant="outline"
              size="sm"
              className="border-slate-200 text-xs"
              render={
                <a href="/api/beta/admin/export?format=csv&dataset=feedback" />
              }
            >
              <Download className="size-3.5 text-[#0F5E59]" />
              CSV Feedback
            </Button>

            <Button
              nativeButton={false}
              size="sm"
              className="bg-[#0F5E59] text-xs text-white hover:bg-[#0B4A46]"
              render={
                <a href="/api/beta/admin/export?format=json&dataset=all" />
              }
            >
              <Download className="size-3.5" />
              Exportar JSON
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-[1440px] flex-col gap-5 px-4 py-6 sm:px-6 lg:px-8">
        {(!supabaseConfigured || !hasServiceRoleKey) && (
          <div className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-950">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-700" />
            <div>
              <p className="font-semibold">
                Configuración de servidor incompleta para telemetría global
              </p>
              <p className="mt-0.5">
                Asegúrate de configurar Supabase Auth y{' '}
                <code>la clave de servicio de servidor</code>, y de haber
                aplicado la migración{' '}
                <code>0008_closed_beta_telemetry.sql</code>.
              </p>
            </div>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-lg border border-rose-200 bg-white p-3.5 text-xs text-rose-900"
          >
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-rose-700" />
            <span>{error}</span>
          </div>
        )}

        {/* KPIs de Resumen */}
        <section
          aria-label="Resumen de actividad beta"
          className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6"
        >
          <Card className="gap-1 py-3.5">
            <CardHeader className="px-4 pb-0">
              <CardDescription className="flex items-center gap-1.5 text-[11px]">
                <Users className="size-3.5 text-[#0F5E59]" />
                Participantes activos
              </CardDescription>
              <CardTitle className="text-2xl tabular-nums">
                {data?.summary.participants.length ?? 0}
              </CardTitle>
            </CardHeader>
            <CardContent className="px-4 text-[11px] text-slate-500">
              {(data?.summary.participants ?? [])
                .map((p) => `${p.internalUserId} (${p.eventsCount})`)
                .join(' · ') || 'Sin actividad registrada'}
            </CardContent>
          </Card>

          <Card className="gap-1 py-3.5">
            <CardHeader className="px-4 pb-0">
              <CardDescription className="flex items-center gap-1.5 text-[11px]">
                <Activity className="size-3.5 text-[#0F5E59]" />
                Búsquedas
              </CardDescription>
              <CardTitle className="text-2xl tabular-nums">
                {data?.summary.searches.total ?? 0}
              </CardTitle>
            </CardHeader>
            <CardContent className="px-4 text-[11px] text-slate-500">
              {data?.summary.searches.success ?? 0} OK ·{' '}
              {data?.summary.searches.partialError ?? 0} parcial ·{' '}
              {data?.summary.searches.error ?? 0} error
            </CardContent>
          </Card>

          <Card className="gap-1 py-3.5">
            <CardHeader className="px-4 pb-0">
              <CardDescription className="flex items-center gap-1.5 text-[11px]">
                <Sparkles className="size-3.5 text-[#0F5E59]" />
                Síntesis generadas
              </CardDescription>
              <CardTitle className="text-2xl tabular-nums">
                {data?.summary.syntheses.success ?? 0}
              </CardTitle>
            </CardHeader>
            <CardContent className="px-4 text-[11px] text-slate-500">
              de {data?.summary.syntheses.total ?? 0} intentos ·{' '}
              {data?.summary.syntheses.totalAbstractOnlyUsed ?? 0} abs /{' '}
              {data?.summary.syntheses.totalFullTextUsed ?? 0} FT
            </CardContent>
          </Card>

          <Card className="gap-1 py-3.5">
            <CardHeader className="px-4 pb-0">
              <CardDescription className="flex items-center gap-1.5 text-[11px]">
                <AlertTriangle className="size-3.5 text-amber-600" />
                Incidencias / errores
              </CardDescription>
              <CardTitle className="text-2xl tabular-nums">
                {totalErrors}
              </CardTitle>
            </CardHeader>
            <CardContent className="px-4 text-[11px] text-slate-500">
              {data?.summary.syntheses.error ?? 0} errores en síntesis
            </CardContent>
          </Card>

          <Card className="gap-1 py-3.5">
            <CardHeader className="px-4 pb-0">
              <CardDescription className="flex items-center gap-1.5 text-[11px]">
                <Clock className="size-3.5 text-[#0F5E59]" />
                T. medio búsqueda
              </CardDescription>
              <CardTitle className="text-2xl tabular-nums">
                {data?.summary.searches.avgDurationMs ?? 0} ms
              </CardTitle>
            </CardHeader>
            <CardContent className="px-4 text-[11px] text-slate-500">
              Media {data?.summary.searches.avgFinalStudiesCount ?? 0} estudios
            </CardContent>
          </Card>

          <Card className="gap-1 py-3.5">
            <CardHeader className="px-4 pb-0">
              <CardDescription className="flex items-center gap-1.5 text-[11px]">
                <Clock className="size-3.5 text-[#0F5E59]" />
                T. medio síntesis
              </CardDescription>
              <CardTitle className="text-2xl tabular-nums">
                {data?.summary.syntheses.avgDurationMs ?? 0} ms
              </CardTitle>
            </CardHeader>
            <CardContent className="px-4 text-[11px] text-slate-500">
              Feedback: {data?.summary.feedback.total ?? 0} registros
            </CardContent>
          </Card>
        </section>

        {/* Resumen OpenAlex y Fuentes */}
        {data && (
          <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Card className="gap-2 py-4">
              <CardHeader className="px-5 pb-1">
                <CardTitle className="text-sm">
                  Rendimiento por fuente científica
                </CardTitle>
              </CardHeader>
              <CardContent className="px-5">
                {Object.keys(data.summary.searches.bySource).length === 0 ? (
                  <p className="text-xs text-slate-500">
                    Sin llamadas registradas aún.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    {Object.entries(data.summary.searches.bySource).map(
                      ([src, stats]) => (
                        <div
                          key={src}
                          className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 text-xs"
                        >
                          <p className="font-semibold text-slate-800">{src}</p>
                          <p className="mt-1 text-[11px] text-slate-600">
                            {stats.successes}/{stats.calls} OK ·{' '}
                            {stats.avgDurationMs} ms
                          </p>
                          <p className="text-[11px] text-slate-500">
                            {stats.totalFetched} registros recuperados
                          </p>
                        </div>
                      )
                    )}
                  </div>
                )}
              </CardContent>
            </Card>

            <Card className="gap-2 py-4">
              <CardHeader className="px-5 pb-1">
                <CardTitle className="text-sm">
                  Observabilidad filtro OpenAlex exclusivo
                </CardTitle>
              </CardHeader>
              <CardContent className="px-5 text-xs text-slate-600">
                <div className="flex flex-wrap gap-3">
                  <span>
                    Antes:{' '}
                    <strong className="text-slate-900">
                      {data.summary.openAlexFilter.exclusiveBeforeTotal}
                    </strong>
                  </span>
                  <span>
                    Conservados:{' '}
                    <strong className="text-emerald-700">
                      {data.summary.openAlexFilter.exclusiveKeptTotal}
                    </strong>
                  </span>
                  <span>
                    Descartados:{' '}
                    <strong className="text-amber-800">
                      {data.summary.openAlexFilter.exclusiveDiscardedTotal}
                    </strong>
                  </span>
                </div>
                {Object.keys(data.summary.openAlexFilter.discardReasons)
                  .length > 0 && (
                  <ul className="mt-2 space-y-1 text-[11px] text-slate-500">
                    {Object.entries(
                      data.summary.openAlexFilter.discardReasons
                    ).map(([reason, count]) => (
                      <li key={reason}>
                        <span className="font-semibold text-slate-700">
                          {count}×
                        </span>{' '}
                        {reason}
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </section>
        )}

        {/* Filtros e Historial de búsquedas */}
        <Card className="gap-3 py-4">
          <CardHeader className="px-5 pb-0">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <CardTitle className="text-sm">Historial de búsquedas</CardTitle>
                <CardDescription className="text-xs">
                  Correlación por searchId: fuentes, filtro OpenAlex, síntesis y
                  feedback opcional
                </CardDescription>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Filter className="size-3.5 text-slate-400" />
                <select
                  aria-label="Filtrar por rol"
                  value={actorRoleFilter}
                  onChange={(e) => setActorRoleFilter(e.target.value)}
                  className="h-8 rounded-md border border-slate-200 bg-white px-2 text-xs"
                >
                  <option value="">Todos los roles</option>
                  <option value="participant">Participantes</option>
                  <option value="owner">Propietario</option>
                </select>
                <select
                  aria-label="Filtrar por estado"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="h-8 rounded-md border border-slate-200 bg-white px-2 text-xs"
                >
                  <option value="">Todos los estados</option>
                  <option value="success">Éxito</option>
                  <option value="partial_error">Error parcial</option>
                  <option value="error">Error</option>
                </select>
              </div>
            </div>
          </CardHeader>

          <CardContent className="px-5">
            {loading && !data ? (
              <div className="flex items-center gap-2 py-8 text-xs text-slate-500">
                <Loader2 className="size-4 animate-spin text-[#0F5E59]" />
                Cargando historial técnico...
              </div>
            ) : !data || data.searchHistory.length === 0 ? (
              <p className="py-6 text-xs text-slate-500">
                No hay búsquedas registradas con los filtros actuales.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[900px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                      <th className="py-2 pr-3">Fecha</th>
                      <th className="py-2 pr-3">Usuario interno</th>
                      <th className="py-2 pr-3">Consulta minimizada</th>
                      <th className="py-2 pr-3">Fuentes</th>
                      <th className="py-2 pr-3">Únicos</th>
                      <th className="py-2 pr-3">OpenAlex (K/D)</th>
                      <th className="py-2 pr-3">Síntesis</th>
                      <th className="py-2 pr-3">Duración</th>
                      <th className="py-2 pr-3">Feedback</th>
                      <th className="py-2 text-right">Detalle</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.searchHistory.map((item) => (
                      <tr
                        key={item.key}
                        className={
                          selectedSearchId === item.searchId
                            ? 'bg-[#0F5E59]/5'
                            : 'hover:bg-slate-50/70'
                        }
                      >
                        <td className="py-2.5 pr-3 whitespace-nowrap text-[11px] text-slate-600">
                          {formatDateTime(item.createdAt)}
                        </td>
                        <td className="py-2.5 pr-3 whitespace-nowrap">
                          <Badge
                            variant="outline"
                            className="font-mono text-[10px]"
                          >
                            {item.internalUserId}
                          </Badge>
                        </td>
                        <td className="max-w-[260px] py-2.5 pr-3 text-slate-800">
                          <p className="line-clamp-2">
                            {item.queryRedacted ?? '—'}
                          </p>
                        </td>
                        <td className="py-2.5 pr-3 text-[11px]">
                          <div className="flex flex-wrap gap-1">
                            {(item.sourcesSummary ?? []).map((s) => (
                              <span
                                key={s.source}
                                className={`rounded border px-1.5 py-0.5 text-[10px] ${statusBadgeClass(s.status)}`}
                              >
                                {s.source}: {s.fetchedCount}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td className="py-2.5 pr-3 tabular-nums">
                          {item.finalStudiesCount ?? item.uniqueStudiesCount ?? '—'}
                        </td>
                        <td className="py-2.5 pr-3 tabular-nums whitespace-nowrap">
                          <span className="text-emerald-700">
                            {item.openAlexKept}
                          </span>
                          {' / '}
                          <span className="text-amber-800">
                            {item.openAlexDiscarded}
                          </span>
                        </td>
                        <td className="py-2.5 pr-3">
                          <Badge
                            variant="outline"
                            className={`text-[10px] ${statusBadgeClass(item.synthesisStatus)}`}
                          >
                            {item.synthesisStatus === 'none'
                              ? 'Sin síntesis'
                              : item.synthesisStatus}
                          </Badge>
                        </td>
                        <td className="py-2.5 pr-3 whitespace-nowrap tabular-nums text-[11px] text-slate-600">
                          {item.durationMs} ms
                          {item.synthesisDurationMs !== null
                            ? ` + ${item.synthesisDurationMs} ms`
                            : ''}
                        </td>
                        <td className="py-2.5 pr-3 text-[11px]">
                          {item.feedbackCount > 0 ? (
                            <span className="inline-flex items-center gap-1 font-medium text-[#0F5E59]">
                              <MessageSquare className="size-3" />
                              {item.feedbackCount}
                            </span>
                          ) : (
                            <span className="text-slate-400">0</span>
                          )}
                        </td>
                        <td className="py-2.5 text-right">
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            disabled={!item.searchId}
                            onClick={() =>
                              void handleInspectSearch(item.searchId)
                            }
                            className="border-slate-200 text-[11px]"
                          >
                            <Eye className="size-3" />
                            Ver
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Detalle de búsqueda seleccionada */}
        {selectedSearchId && (
          <Card className="gap-3 border-[#0F5E59]/30 py-4">
            <CardHeader className="px-5 pb-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-sm">
                    Detalle correlacionado de búsqueda
                  </CardTitle>
                  <CardDescription className="font-mono text-[11px]">
                    searchId: {selectedSearchId}
                  </CardDescription>
                </div>
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => {
                    setSelectedSearchId(null);
                    setDetailData(null);
                  }}
                >
                  Cerrar detalle
                </Button>
              </div>
            </CardHeader>

            <CardContent className="space-y-4 px-5 text-xs">
              {detailLoading ? (
                <div className="flex items-center gap-2 py-4 text-slate-500">
                  <Loader2 className="size-4 animate-spin text-[#0F5E59]" />
                  Cargando detalle completo...
                </div>
              ) : !detailData ? (
                <p className="text-slate-500">
                  No se pudo cargar el detalle de esta búsqueda.
                </p>
              ) : (
                <>
                  {/* Eventos técnicos (búsqueda + síntesis) */}
                  <div className="space-y-2">
                    <h3 className="font-semibold text-slate-900">
                      Eventos técnicos ({detailData.events.length})
                    </h3>
                    {detailData.events.map((ev) => (
                      <div
                        key={ev.id}
                        className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <Badge variant="outline" className="text-[10px]">
                              {ev.event_type}
                            </Badge>
                            <Badge
                              variant="outline"
                              className={`text-[10px] ${statusBadgeClass(ev.status)}`}
                            >
                              {ev.status} (HTTP {ev.http_status})
                            </Badge>
                            <span className="font-mono text-[11px] text-slate-500">
                              {ev.duration_ms} ms
                            </span>
                          </div>
                          <span className="text-[11px] text-slate-500">
                            {formatDateTime(ev.created_at)}
                          </span>
                        </div>

                        {ev.error_message && (
                          <p className="rounded bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-900">
                            Error ({ev.error_code ?? 'ERROR'}):{' '}
                            {ev.error_message}
                          </p>
                        )}

                        {ev.sources_summary && (
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                            {ev.sources_summary.map((s) => (
                              <div
                                key={s.source}
                                className="rounded border border-slate-200 bg-white p-2 text-[11px]"
                              >
                                <p className="font-semibold">{s.source}</p>
                                <p>
                                  Estado: {s.status} · Total: {s.totalFound} ·
                                  Traídos: {s.fetchedCount} · {s.durationMs} ms
                                </p>
                                {s.errorMessage && (
                                  <p className="mt-1 text-rose-700">
                                    {s.errorMessage}
                                  </p>
                                )}
                              </div>
                            ))}
                          </div>
                        )}

                        {ev.event_type === 'synthesis' && (
                          <div className="space-y-1 text-[11px] text-slate-700">
                            <p>
                              Modelo: <code>{ev.synthesis_model ?? '—'}</code>{' '}
                              · Estudios usados:{' '}
                              <strong>{ev.studies_used_count ?? 0}</strong> ·
                              Abstract only:{' '}
                              <strong>{ev.abstract_only_count ?? 0}</strong> ·
                              Full text:{' '}
                              <strong>{ev.full_text_count ?? 0}</strong>
                            </p>
                            {ev.claim_supporting_study_ids && (
                              <pre className="max-h-40 overflow-auto rounded border border-slate-200 bg-white p-2 font-mono text-[10px] text-slate-700">
                                {JSON.stringify(
                                  ev.claim_supporting_study_ids,
                                  null,
                                  2
                                )}
                              </pre>
                            )}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>

                  {/* Detalle OpenAlex exclusivo */}
                  <div className="space-y-2">
                    <h3 className="font-semibold text-slate-900">
                      Filtro exclusivo de OpenAlex ({detailData.openAlexLogs.length}{' '}
                      pasadas)
                    </h3>
                    {detailData.openAlexLogs.length === 0 ? (
                      <p className="text-[11px] text-slate-500">
                        Sin registros del filtro OpenAlex para esta búsqueda.
                      </p>
                    ) : (
                      detailData.openAlexLogs.map((log) => (
                        <div
                          key={log.id}
                          className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2"
                        >
                          <div className="flex flex-wrap items-center gap-3 text-[11px]">
                            <Badge variant="outline" className="text-[10px]">
                              Pasada: {log.pass_stage}
                            </Badge>
                            <span>
                              Antes:{' '}
                              <strong>{log.exclusive_before_count}</strong>
                            </span>
                            <span className="text-emerald-700">
                              Conservados:{' '}
                              <strong>{log.exclusive_kept_count}</strong>
                            </span>
                            <span className="text-amber-800">
                              Descartados:{' '}
                              <strong>{log.exclusive_discarded_count}</strong>
                            </span>
                          </div>

                          {log.detected_pic_concepts.length > 0 && (
                            <div className="flex flex-wrap gap-1.5 text-[10px]">
                              {log.detected_pic_concepts.map((c, idx) => (
                                <span
                                  key={idx}
                                  className="rounded border border-slate-200 bg-white px-2 py-0.5"
                                >
                                  {String(c.role ?? '')}:{' '}
                                  {String(c.englishTerm ?? '')}
                                </span>
                              ))}
                            </div>
                          )}

                          {log.evaluated_studies.length > 0 && (
                            <div className="overflow-x-auto">
                              <table className="w-full border-collapse text-left text-[11px]">
                                <thead>
                                  <tr className="border-b border-slate-200 text-slate-500">
                                    <th className="py-1 pr-2">Estado</th>
                                    <th className="py-1 pr-2">PMID / DOI</th>
                                    <th className="py-1 pr-2">Coincidencias</th>
                                    <th className="py-1">Motivo</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                  {log.evaluated_studies.map((st, idx) => (
                                    <tr key={idx}>
                                      <td className="py-1 pr-2 whitespace-nowrap">
                                        {st.keep ? (
                                          <span className="font-medium text-emerald-700">
                                            Conservado
                                          </span>
                                        ) : (
                                          <span className="font-medium text-amber-800">
                                            Descartado
                                          </span>
                                        )}
                                      </td>
                                      <td className="py-1 pr-2 font-mono text-[10px]">
                                        {st.pmid ? `PMID:${st.pmid} ` : ''}
                                        {st.doi ? `DOI:${st.doi}` : ''}
                                        {!st.pmid && !st.doi
                                          ? String(st.studyId ?? '—')
                                          : ''}
                                      </td>
                                      <td className="py-1 pr-2 tabular-nums">
                                        P:{String(st.matchedPopulationCount ?? 0)}{' '}
                                        · I/C:{String(st.matchedActionCount ?? 0)}{' '}
                                        ({String(st.totalConceptsMatched ?? 0)}/
                                        {String(st.totalConcepts ?? 0)})
                                      </td>
                                      <td className="py-1 text-slate-700">
                                        {String(st.reason ?? '')}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>
                      ))
                    )}
                  </div>

                  {/* Feedback asociado */}
                  <div className="space-y-2">
                    <h3 className="font-semibold text-slate-900">
                      Feedback vinculado ({detailData.feedback.length})
                    </h3>
                    {detailData.feedback.length === 0 ? (
                      <p className="text-[11px] text-slate-500">
                        Sin feedback registrado en esta búsqueda.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {detailData.feedback.map((fb) => (
                          <div
                            key={fb.id}
                            className="rounded-lg border border-slate-200 bg-white p-2.5 text-[11px]"
                          >
                            <div className="flex flex-wrap items-center gap-2">
                              <Badge variant="outline" className="text-[10px]">
                                {fb.internal_user_id}
                              </Badge>
                              <Badge variant="outline" className="text-[10px]">
                                {formatRatingLabel(fb.rating)}
                              </Badge>
                              {fb.category && (
                                <Badge
                                  variant="outline"
                                  className="text-[10px]"
                                >
                                  {fb.category}
                                </Badge>
                              )}
                              {fb.pmid && (
                                <span className="font-mono text-slate-600">
                                  PMID: {fb.pmid}
                                </span>
                              )}
                              {fb.doi && (
                                <span className="font-mono text-slate-600">
                                  DOI: {fb.doi}
                                </span>
                              )}
                            </div>
                            {fb.comment && (
                              <p className="mt-1.5 text-slate-800">
                                {fb.comment}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        )}

        {/* Último feedback recibido */}
        {data && data.feedback.length > 0 && (
          <Card className="gap-2 py-4">
            <CardHeader className="px-5 pb-1">
              <CardTitle className="text-sm">
                Valoraciones recientes de participantes
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 px-5">
              {data.feedback.slice(0, 15).map((fb) => (
                <div
                  key={fb.id}
                  className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-slate-200 bg-white p-3 text-xs"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant="outline" className="font-mono text-[10px]">
                        {fb.internal_user_id}
                      </Badge>
                      <Badge variant="outline" className="text-[10px]">
                        {formatRatingLabel(fb.rating)}
                      </Badge>
                      {fb.target_type === 'study' && (
                        <Badge variant="outline" className="text-[10px]">
                          Artículo
                        </Badge>
                      )}
                      {fb.pmid && (
                        <span className="font-mono text-[11px] text-slate-600">
                          PMID {fb.pmid}
                        </span>
                      )}
                      {fb.doi && (
                        <span className="font-mono text-[11px] text-slate-600">
                          DOI {fb.doi}
                        </span>
                      )}
                    </div>
                    {fb.comment && (
                      <p className="text-slate-800">{fb.comment}</p>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-slate-400">
                      {formatDateTime(fb.created_at)}
                    </span>
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() => void handleInspectSearch(fb.search_id)}
                      className="text-[11px]"
                    >
                      Ver búsqueda
                    </Button>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        )}

        {/* Limpieza discreta de registros de beta */}
        <section className="rounded-lg border border-slate-200 bg-white px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-slate-600">
              Gestión de datos de la beta cerrada
            </span>
            <button
              type="button"
              onClick={() => {
                setPurgeOpen((v) => !v);
                setPurgeFeedback(null);
              }}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-rose-700 hover:underline"
            >
              <Trash2 className="size-3" />
              {purgeOpen ? 'Ocultar limpieza' : 'Borrar registros de beta'}
            </button>
          </div>

          {purgeOpen && (
            <div className="mt-3 space-y-3 rounded-md border border-rose-200 bg-rose-50/40 p-3 text-xs">
              <p className="text-rose-950">
                Esta acción elimina permanentemente los registros seleccionados
                de Supabase mediante <code>DELETE /api/beta/admin/records</code>.
              </p>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Ámbito de borrado"
                  value={purgeScope}
                  onChange={(e) =>
                    setPurgeScope(
                      e.target.value as 'all' | 'telemetry' | 'feedback'
                    )
                  }
                  className="h-8 rounded-md border border-slate-200 bg-white px-2 text-xs"
                >
                  <option value="all">Todo (telemetría + OpenAlex + feedback)</option>
                  <option value="telemetry">Solo telemetría y OpenAlex</option>
                  <option value="feedback">Solo feedback</option>
                </select>

                <Input
                  type="text"
                  value={purgeConfirmText}
                  onChange={(e) => setPurgeConfirmText(e.target.value)}
                  placeholder="Escribe DELETE_BETA_RECORDS"
                  aria-label="Confirmación explícita de borrado"
                  className="h-8 w-56 bg-white font-mono text-xs"
                />

                <Button
                  type="button"
                  size="xs"
                  variant="destructive"
                  disabled={purgeLoading}
                  onClick={() => void handlePurgeRecords()}
                  className="h-8"
                >
                  {purgeLoading ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="size-3.5" />
                  )}
                  Confirmar borrado
                </Button>
              </div>

              {purgeFeedback && (
                <p className="flex items-center gap-1.5 text-[11px] text-slate-800">
                  <CheckCircle2 className="size-3.5 text-[#0F5E59]" />
                  {purgeFeedback}
                </p>
              )}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
