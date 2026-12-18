'use client';

import { useState } from 'react';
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
import { Separator } from '@/components/ui/separator';
import type { ClinicalSearchStrategy, SearchAudit } from '@/lib/types';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Database,
  Info,
  Layers,
  Microscope,
} from 'lucide-react';

interface SearchStrategyPanelProps {
  strategy: ClinicalSearchStrategy | null;
  audit: SearchAudit | null;
}

export function SearchStrategyPanel({
  strategy,
  audit,
}: SearchStrategyPanelProps) {
  const [queriesOpen, setQueriesOpen] = useState(false);

  if (!strategy || !audit) {
    return (
      <Card className="gap-3 rounded-lg border border-slate-200 bg-white py-4 ring-0">
        <CardHeader className="px-4 pb-0">
          <CardTitle className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Microscope className="size-4 text-[#0F5E59]" />
            Estrategia de búsqueda
          </CardTitle>
        </CardHeader>
        <CardContent className="px-4 text-xs leading-relaxed text-slate-600">
          <p>
            Cuando ejecutes una consulta clínica, aquí verás los términos
            normalizados en inglés, los descriptores MeSH aplicados, las fuentes
            abiertas consultadas en paralelo y el resumen de deduplicación.
          </p>
        </CardContent>
      </Card>
    );
  }

  const pubmedAudit = audit.sources.find((s) => s.source === 'pubmed');
  const europeAudit = audit.sources.find((s) => s.source === 'europe_pmc');
  const openAlexAudit = audit.sources.find((s) => s.source === 'openalex');

  return (
    <Card className="gap-3 rounded-lg border border-slate-200 bg-white py-4 ring-0">
      <CardHeader className="px-4 pb-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Microscope className="size-4 text-[#0F5E59]" />
            Estrategia de búsqueda
          </CardTitle>

          <Badge
            variant="outline"
            className={
              strategy.queryBuilderMode === 'gemini_clinical_translator'
                ? 'rounded border-[#0F5E59]/25 bg-[#0F5E59]/5 text-[#0F5E59] text-[10px]'
                : 'rounded border-slate-200 bg-slate-50 text-slate-700 text-[10px]'
            }
          >
            {strategy.queryBuilderMode === 'gemini_clinical_translator'
              ? 'Normalización Gemini'
              : 'Diccionario local'}
          </Badge>
        </div>
      </CardHeader>

      <CardContent className="flex flex-col gap-4 px-4 text-xs">
        {/* Aviso explícito de rigor: no es revisión sistemática formal */}
        <div className="flex items-start gap-2 rounded-md border border-amber-200/80 border-l-2 border-l-amber-500 bg-amber-50/40 p-2.5 text-[11px] leading-relaxed text-amber-950">
          <Info className="mt-0.5 size-3.5 shrink-0 text-amber-700" />
          <p>{strategy.disclaimer}</p>
        </div>

        {/* Consulta original, corrección y consulta en inglés */}
        <div className="flex flex-col gap-2 rounded-md border border-slate-200 bg-slate-50/60 p-2.5 text-[11px]">
          <div>
            <span className="font-semibold text-slate-700">
              Consulta original:{' '}
            </span>
            <span className="text-slate-900">{strategy.originalQuestion}</span>
          </div>

          {strategy.correctedOriginal &&
            strategy.correctedOriginal.toLowerCase() !==
              strategy.originalQuestion.toLowerCase() && (
              <div>
                <span className="font-semibold text-[#0F5E59]">
                  Corrección clínica:{' '}
                </span>
                <span className="text-slate-900">
                  {strategy.correctedOriginal}
                </span>
              </div>
            )}

          {strategy.englishQuery && (
            <div>
              <span className="font-semibold text-slate-700">
                Términos en inglés:{' '}
              </span>
              <span className="font-mono text-slate-800">
                {strategy.englishQuery}
              </span>
            </div>
          )}

          {strategy.relaxedFallbackApplied && (
            <div className="mt-1 rounded border border-sky-200 bg-sky-50 px-2 py-1 text-[10px] text-sky-900">
              Reparación controlada aplicada: se reajustó la consulta
              conservando la especificidad clínica (población/intervención) para
              mejorar cobertura o pertinencia.
            </div>
          )}

          {strategy.translationFailureReason && (
            <div className="mt-1 rounded border border-amber-200 bg-amber-50 px-2 py-1 text-[10px] text-amber-900">
              <span className="font-semibold">Fallback traductor IA: </span>
              {strategy.translationFailureReason}
            </div>
          )}

          {strategy.repairAudit?.linguisticValidation.hasSpanishLeakage && (
            <div className="mt-1 rounded border border-rose-200 bg-rose-50 px-2 py-1 text-[10px] text-rose-900">
              <span className="font-semibold">
                Alerta lingüística (términos sin traducir):{' '}
              </span>
              {strategy.repairAudit.linguisticValidation.flaggedSpanishTokens.join(
                ', '
              )}
            </div>
          )}

          {strategy.repairAudit &&
            strategy.repairAudit.linguisticValidation
              .preservedAcronymsOrProperNames.length > 0 && (
              <div className="text-[10px] text-slate-600">
                <span className="font-semibold">
                  Acrónimos/epónimos preservados:{' '}
                </span>
                {strategy.repairAudit.linguisticValidation.preservedAcronymsOrProperNames.join(
                  ', '
                )}
              </div>
            )}

          {strategy.repairAudit?.limitationNotice && (
            <div className="mt-1 rounded border border-amber-200 bg-amber-50 px-2 py-1 text-[10px] text-amber-900">
              <span className="font-semibold">Limitación detectada: </span>
              {strategy.repairAudit.limitationNotice}
            </div>
          )}

          {strategy.repairAudit && strategy.repairAudit.steps.length > 0 && (
            <div className="mt-1 flex flex-col gap-1 rounded border border-slate-200 bg-white px-2 py-1.5 text-[10px] text-slate-700">
              <span className="font-semibold text-slate-800">
                Auditoría de reparación ({strategy.repairAudit.steps.length}):
              </span>
              {strategy.repairAudit.steps.map((s) => (
                <div key={`${s.step}-${s.stage}`} className="leading-snug">
                  <strong>Paso {s.step}:</strong> {s.reason} → {s.action}
                  {s.hitsBefore !== undefined && s.hitsAfter !== undefined
                    ? ` (${s.hitsBefore} → ${s.hitsAfter} estudios)`
                    : ''}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Conceptos interpretados y MeSH */}
        <div className="flex flex-col gap-2">
          <h3 className="font-semibold text-slate-800">
            Conceptos clínicos y MeSH ({strategy.concepts.length})
          </h3>
          <div className="flex flex-col gap-2">
            {strategy.concepts.map((concept, idx) => (
              <div
                key={`${concept.englishTerm}-${idx}`}
                className="rounded-md border border-slate-200/90 bg-white p-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <span className="font-medium text-slate-900">
                    {concept.englishTerm}
                  </span>
                  {concept.meshTerm ? (
                    <Badge
                      variant="outline"
                      className="rounded border-[#0F5E59]/25 bg-[#0F5E59]/5 text-[#0F5E59] text-[10px]"
                    >
                      MeSH: {concept.meshTerm}
                    </Badge>
                  ) : (
                    <Badge
                      variant="secondary"
                      className="rounded bg-slate-100 text-slate-600 text-[10px]"
                    >
                      Texto libre
                    </Badge>
                  )}
                </div>
                {concept.originalTerm.toLowerCase() !==
                  concept.englishTerm.toLowerCase() && (
                  <p className="mt-1 text-[11px] text-slate-500">
                    Origen: &ldquo;{concept.originalTerm}&rdquo;
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>

        <Separator />

        {/* Fuentes consultadas en paralelo */}
        <div className="flex flex-col gap-2">
          <h3 className="flex items-center gap-1.5 font-semibold text-slate-800">
            <Database className="size-3.5 text-[#0F5E59]" />
            Fuentes consultadas en paralelo
          </h3>
          <div className="flex flex-col gap-2">
            {audit.sources.map((src) => (
              <div
                key={src.source}
                className="rounded-md border border-slate-200/90 bg-white p-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-slate-800">
                    {src.sourceLabel}
                  </span>
                  {src.status === 'success' ? (
                    <Badge
                      variant="outline"
                      className="rounded border-emerald-200 bg-emerald-50/50 text-emerald-800 text-[10px] tabular-nums"
                    >
                      <CheckCircle2 className="size-3" />
                      {src.durationMs} ms
                    </Badge>
                  ) : (
                    <Badge variant="destructive" className="rounded text-[10px]">
                      <AlertCircle className="size-3" />
                      Error
                    </Badge>
                  )}
                </div>

                {src.status === 'success' ? (
                  <div className="mt-1 flex flex-col gap-1">
                    <p className="text-[11px] text-slate-600">
                      {src.fetchedCount} recuperados (de{' '}
                      {src.totalFound.toLocaleString('es-ES')} coincidencias
                      totales)
                    </p>
                    {src.usedRelaxedFallback && (
                      <span className="text-[10px] font-medium text-sky-800">
                        Se aplicó consulta ampliada tras 0 resultados con la
                        booleana estricta.
                      </span>
                    )}
                  </div>
                ) : (
                  <div className="mt-1 flex flex-col gap-0.5 text-[11px] text-red-700">
                    <p>{src.errorMessage}</p>
                    <p className="text-[10px] text-slate-600">
                      El fallo técnico de esta fuente no equivale a ausencia de
                      evidencia científica.
                    </p>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>

        <Separator />

        {/* Deduplicación */}
        <div className="flex flex-col gap-1.5">
          <h3 className="flex items-center gap-1.5 font-semibold text-slate-800">
            <Layers className="size-3.5 text-[#0F5E59]" />
            Unificación y deduplicación
          </h3>
          <div className="grid grid-cols-2 gap-2 rounded-md border border-slate-200/80 bg-slate-50/60 p-2.5 text-[11px] tabular-nums">
            <div>
              <span className="text-slate-500">Registros brutos:</span>{' '}
              <strong className="text-slate-900">
                {audit.deduplication.rawTotal}
              </strong>
            </div>
            <div>
              <span className="text-slate-500">Únicos:</span>{' '}
              <strong className="text-slate-900">
                {audit.deduplication.deduplicatedTotal}
              </strong>
            </div>
            <div>
              <span className="text-slate-500">Duplicados (DOI):</span>{' '}
              <strong className="text-slate-900">
                {audit.deduplication.matchedByDoi}
              </strong>
            </div>
            <div>
              <span className="text-slate-500">Duplicados (PMID):</span>{' '}
              <strong className="text-slate-900">
                {audit.deduplication.matchedByPmid}
              </strong>
            </div>
            {(audit.deduplication.matchedByPmcid ?? 0) > 0 && (
              <div>
                <span className="text-slate-500">Duplicados (PMCID):</span>{' '}
                <strong className="text-slate-900">
                  {audit.deduplication.matchedByPmcid}
                </strong>
              </div>
            )}
            {(audit.deduplication.matchedByTitleYear ?? 0) > 0 && (
              <div>
                <span className="text-slate-500">Duplicados (Título/Año):</span>{' '}
                <strong className="text-slate-900">
                  {audit.deduplication.matchedByTitleYear}
                </strong>
              </div>
            )}
          </div>
        </div>

        {/* Queries booleanas exactas */}
        <Collapsible open={queriesOpen} onOpenChange={setQueriesOpen}>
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
            <span>Ver consultas booleanas ejecutadas</span>
            {queriesOpen ? (
              <ChevronUp className="size-3.5" />
            ) : (
              <ChevronDown className="size-3.5" />
            )}
          </CollapsibleTrigger>

          <CollapsibleContent className="mt-2 flex flex-col gap-2.5">
            <div>
              <p className="mb-1 text-[11px] font-medium text-slate-700">
                PubMed E-utilities{' '}
                {pubmedAudit?.usedRelaxedFallback
                  ? '(consulta ampliada ejecutada):'
                  : '(enviada):'}
              </p>
              <pre className="overflow-x-auto rounded-md bg-slate-900 p-2.5 font-mono text-[11px] leading-relaxed text-slate-100 whitespace-pre-wrap break-words">
                {pubmedAudit?.queryExecuted ?? strategy.pubmedQuery}
              </pre>
            </div>

            {pubmedAudit?.strictQueryZeroHits && (
              <div>
                <p className="mb-1 text-[11px] font-medium text-slate-500">
                  PubMed estricta inicial (0 resultados):
                </p>
                <pre className="overflow-x-auto rounded-md bg-slate-100 p-2 font-mono text-[10px] leading-relaxed text-slate-600 whitespace-pre-wrap break-words">
                  {pubmedAudit.strictQueryZeroHits}
                </pre>
              </div>
            )}

            {pubmedAudit?.translatedQuery && (
              <div>
                <p className="mb-1 text-[11px] font-medium text-slate-700">
                  Traducción interna de PubMed:
                </p>
                <pre className="overflow-x-auto rounded-md bg-slate-100 p-2 font-mono text-[10px] leading-relaxed text-slate-700 whitespace-pre-wrap break-words">
                  {pubmedAudit.translatedQuery}
                </pre>
              </div>
            )}

            <div>
              <p className="mb-1 text-[11px] font-medium text-slate-700">
                Europe PMC{' '}
                {europeAudit?.usedRelaxedFallback
                  ? '(consulta ampliada ejecutada):'
                  : '(enviada):'}
              </p>
              <pre className="overflow-x-auto rounded-md bg-slate-900 p-2.5 font-mono text-[11px] leading-relaxed text-slate-100 whitespace-pre-wrap break-words">
                {europeAudit?.queryExecuted ?? strategy.europePmcQuery}
              </pre>
            </div>

            {europeAudit?.strictQueryZeroHits && (
              <div>
                <p className="mb-1 text-[11px] font-medium text-slate-500">
                  Europe PMC estricta inicial (0 resultados):
                </p>
                <pre className="overflow-x-auto rounded-md bg-slate-100 p-2 font-mono text-[10px] leading-relaxed text-slate-600 whitespace-pre-wrap break-words">
                  {europeAudit.strictQueryZeroHits}
                </pre>
              </div>
            )}

            {(openAlexAudit?.queryExecuted || strategy.openAlexQuery) && (
              <div>
                <p className="mb-1 text-[11px] font-medium text-slate-700">
                  OpenAlex (enviada):
                </p>
                <pre className="overflow-x-auto rounded-md bg-slate-900 p-2.5 font-mono text-[11px] leading-relaxed text-slate-100 whitespace-pre-wrap break-words">
                  {openAlexAudit?.queryExecuted ?? strategy.openAlexQuery}
                </pre>
              </div>
            )}
          </CollapsibleContent>
        </Collapsible>
      </CardContent>
    </Card>
  );
}
