'use client';

import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import type { NormalizedStudy } from '@/lib/types';
import {
  BookOpen,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileText,
  Flag,
  LockOpen,
  Tag,
} from 'lucide-react';

interface StudyCardProps {
  study: NormalizedStudy;
  citationNumber?: number;
  traceabilityRole?: 'supporting' | 'contradicting' | null;
  activeClaimId?: string | null;
  isDimmed?: boolean;
  isFocused?: boolean;
  onOpenDetail?: (study: NormalizedStudy) => void;
  onFlagStudy?: (study: NormalizedStudy) => void;
}

function getAvailabilityClass(status: NormalizedStudy['availabilityStatus']) {
  switch (status) {
    case 'open_access_full_text':
      return 'text-emerald-800';
    case 'abstract_available':
      return 'text-slate-600';
    case 'metadata_only':
      return 'text-amber-800';
  }
}

function getDesignBadgeClass(
  design: NormalizedStudy['evaluation']['studyDesign']
) {
  switch (design) {
    case 'clinical_guideline':
      return 'border-slate-300 bg-slate-100 text-slate-800';
    case 'systematic_review':
      return 'border-[#0F5E59]/25 bg-[#0F5E59]/6 text-[#0F5E59]';
    case 'randomized_controlled_trial':
    case 'clinical_trial':
      return 'border-slate-200 bg-slate-50 text-slate-700';
    case 'protocol':
    case 'preprint':
      return 'border-amber-200/90 bg-amber-50/60 text-amber-800';
    default:
      return 'border-slate-200 bg-white text-slate-600';
  }
}

function formatSourceLabel(src: NormalizedStudy['sources'][number]): string {
  return src === 'pubmed'
    ? 'PubMed'
    : src === 'europe_pmc'
      ? 'Europe PMC'
      : 'OpenAlex';
}

function formatAuthors(authors: string[]): string {
  if (authors.length === 0) return 'Autores no especificados en metadatos';
  if (authors.length <= 4) return authors.join(', ');
  return `${authors.slice(0, 4).join(', ')} + ${authors.length - 4} más`;
}

export function StudyCard({
  study,
  citationNumber,
  traceabilityRole = null,
  activeClaimId = null,
  isDimmed = false,
  isFocused = false,
  onOpenDetail,
  onFlagStudy,
}: StudyCardProps) {
  const [abstractOpen, setAbstractOpen] = useState(false);

  const highlightClass =
    traceabilityRole === 'supporting'
      ? 'border-slate-200 border-l-[3px] border-l-[#0F5E59] bg-[#0F5E59]/[0.02] ring-1 ring-[#0F5E59]/20'
      : traceabilityRole === 'contradicting'
        ? 'border-slate-200 border-l-[3px] border-l-rose-600 bg-rose-50/20 ring-1 ring-rose-500/20'
        : isDimmed
          ? 'border-slate-200/80 bg-white opacity-55 hover:opacity-100'
          : 'border-slate-200 bg-white hover:border-slate-300';

  return (
    <Card
      id={`study-${study.id}`}
      onClick={() => onOpenDetail?.(study)}
      className={`scroll-mt-6 gap-0 rounded-lg border py-0 ring-0 transition-colors ${
        onOpenDetail ? 'cursor-pointer' : ''
      } ${highlightClass} ${isFocused ? 'ring-2 ring-[#0F5E59]/35 ring-offset-2' : ''}`}
    >
      <CardHeader className="gap-2 px-5 pt-4 pb-3">
        {/* Banner de trazabilidad cuando una afirmación está seleccionada */}
        {traceabilityRole && activeClaimId && (
          <div
            className={`flex items-center justify-between rounded-md border px-2.5 py-1 text-xs font-medium ${
              traceabilityRole === 'supporting'
                ? 'border-[#0F5E59]/20 bg-[#0F5E59]/8 text-[#0B4A46]'
                : 'border-rose-200 bg-rose-50/80 text-rose-900'
            }`}
          >
            <span>
              {traceabilityRole === 'supporting'
                ? `Respalda la afirmación ${activeClaimId}`
                : `Contradice la afirmación ${activeClaimId}`}
            </span>
            <span className="font-mono text-[11px]">
              {study.consultationScope === 'full_text_open'
                ? 'Texto completo'
                : 'Abstract'}
            </span>
          </div>
        )}

        {/* Fila superior sobria: [N] + diseño + fuentes como texto + acceso discreto */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {citationNumber !== undefined && (
              <Badge className="h-5 rounded bg-slate-900 px-1.5 font-mono text-[11px] font-semibold text-white">
                [{citationNumber}]
              </Badge>
            )}

            <Badge
              variant="outline"
              className={`rounded text-[11px] font-medium ${getDesignBadgeClass(study.evaluation.studyDesign)}`}
            >
              <Tag className="size-3" />
              {study.evaluation.studyDesignLabel}
            </Badge>

            {study.sources.length > 0 && (
              <span className="text-[11px] text-slate-500">
                {study.sources.map(formatSourceLabel).join(' · ')}
              </span>
            )}
          </div>

          <span
            className={`inline-flex items-center gap-1 text-[11px] font-medium ${getAvailabilityClass(study.availabilityStatus)}`}
          >
            {study.availabilityStatus === 'open_access_full_text' ? (
              <LockOpen className="size-3" />
            ) : study.availabilityStatus === 'abstract_available' ? (
              <FileText className="size-3" />
            ) : (
              <BookOpen className="size-3" />
            )}
            {study.availabilityLabel}
          </span>
        </div>

        {/* Título editorial */}
        <CardTitle className="pt-0.5 text-[17px] font-semibold leading-[1.35] tracking-tight text-slate-900">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenDetail?.(study);
            }}
            className="text-left transition-colors hover:text-[#0F5E59] hover:underline decoration-[#0F5E59]/35 underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F5E59]/35 rounded-xs"
          >
            {study.title}
          </button>
        </CardTitle>

        {/* Revista, año y autores */}
        <div className="flex flex-col gap-0.5 text-xs">
          <p className="font-medium text-slate-700">
            {study.journal ?? 'Revista no especificada'}
            {study.year ? (
              <span className="tabular-nums text-slate-500"> · {study.year}</span>
            ) : (
              ''
            )}
          </p>
          <p className="leading-relaxed text-slate-500">
            {formatAuthors(study.authors)}
          </p>
        </div>
      </CardHeader>

      <CardContent className="flex flex-col gap-2.5 px-5 pt-0 pb-3.5">
        {/* Identificadores reales en línea limpia */}
        <div
          onClick={(e) => e.stopPropagation()}
          className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-slate-100 pt-2.5 text-[11px] text-slate-500"
        >
          <span>
            <span className="font-medium text-slate-600">PMID:</span>{' '}
            {study.pmid ? (
              <a
                href={
                  study.pubmedUrl ??
                  `https://pubmed.ncbi.nlm.nih.gov/${study.pmid}/`
                }
                target="_blank"
                rel="noopener noreferrer"
                className="font-mono text-[#0F5E59] hover:underline"
              >
                {study.pmid}
              </a>
            ) : (
              <span className="text-slate-400">No disponible</span>
            )}
          </span>

          <span>
            <span className="font-medium text-slate-600">DOI:</span>{' '}
            {study.doi ? (
              <a
                href={study.doiUrl ?? `https://doi.org/${study.doi}`}
                target="_blank"
                rel="noopener noreferrer"
                className="font-mono text-[#0F5E59] hover:underline break-all"
              >
                {study.doi}
              </a>
            ) : (
              <span className="text-slate-400">No disponible</span>
            )}
          </span>

          {study.pmcid && (
            <span>
              <span className="font-medium text-slate-600">PMCID:</span>{' '}
              <span className="font-mono text-slate-700">{study.pmcid}</span>
            </span>
          )}

          <span className="sm:ml-auto">
            Alcance:{' '}
            <span className="font-medium text-slate-700">
              {study.consultationScope === 'full_text_open'
                ? 'Texto completo abierto'
                : study.consultationScope === 'abstract_only'
                  ? 'Metadatos + Abstract'
                  : 'Solo metadatos'}
            </span>
          </span>
        </div>

        {/* Abstract colapsable */}
        {study.hasAbstract ? (
          <div onClick={(e) => e.stopPropagation()}>
            <Collapsible open={abstractOpen} onOpenChange={setAbstractOpen}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CollapsibleTrigger
                  render={
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      className="h-7 -ml-1.5 px-2 text-xs font-medium text-[#0F5E59] hover:bg-slate-100 hover:text-[#0B4A46]"
                    />
                  }
                >
                  {abstractOpen ? (
                    <>
                      <ChevronUp className="size-3.5" />
                      Ocultar abstract
                    </>
                  ) : (
                    <>
                      <ChevronDown className="size-3.5" />
                      Leer abstract disponible
                    </>
                  )}
                </CollapsibleTrigger>

                {study.evaluation.classificationBasis === 'title_abstract_cue' && (
                  <span className="text-[11px] text-slate-400">
                    Diseño inferido por título/abstract
                  </span>
                )}
              </div>

              <CollapsibleContent className="mt-2 rounded-md border border-slate-200 bg-slate-50/70 p-3.5 text-[13px] leading-[1.65] text-slate-700 [overflow-wrap:anywhere]">
                {study.abstractSections.length > 0 ? (
                  <div className="flex flex-col gap-2">
                    {study.abstractSections.map((sec, idx) => (
                      <div key={idx}>
                        {sec.label && (
                          <span className="mr-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-900">
                            {sec.label}:
                          </span>
                        )}
                        <span>{sec.text}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p>{study.abstract}</p>
                )}
              </CollapsibleContent>
            </Collapsible>
          </div>
        ) : (
          <p className="text-xs italic text-slate-500">
            Abstract no disponible en PubMed ni Europe PMC para este registro;
            únicamente se recuperaron metadatos bibliográficos.
          </p>
        )}
      </CardContent>

      <CardFooter
        onClick={(e) => e.stopPropagation()}
        className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-transparent px-5 py-2.5"
      >
        <span className="text-[11px] text-slate-400">
          Evaluación formal (RoB 2 / AMSTAR 2 / GRADE): sin puntuaciones automáticas
        </span>

        <div className="flex flex-wrap items-center gap-2">
          {onFlagStudy && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => onFlagStudy(study)}
              className="text-slate-500 hover:bg-slate-100 hover:text-slate-800"
              title="Señalar artículo en el feedback de la beta"
            >
              <Flag className="size-3" />
              Señalar
            </Button>
          )}

          {onOpenDetail && (
            <Button
              type="button"
              variant="default"
              size="xs"
              onClick={() => onOpenDetail(study)}
              className="bg-[#0F5E59] text-white hover:bg-[#0B4A46]"
            >
              <FileText className="size-3" />
              Ver ficha clínica
            </Button>
          )}

          {study.openAccess.fullTextUrl && (
            <Button
              nativeButton={false}
              variant="outline"
              size="xs"
              className="border-emerald-200 bg-white text-emerald-800 hover:bg-emerald-50"
              render={
                <a
                  href={study.openAccess.fullTextUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                />
              }
            >
              <LockOpen className="size-3" />
              Texto completo OA
              <ExternalLink className="size-3" />
            </Button>
          )}

          <Button
            nativeButton={false}
            variant="outline"
            size="xs"
            className="border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
            render={
              <a
                href={study.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
              />
            }
          >
            Fuente original
            <ExternalLink className="size-3" />
          </Button>
        </div>
      </CardFooter>
    </Card>
  );
}
