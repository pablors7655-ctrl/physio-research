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
}

function getAvailabilityBadgeClass(status: NormalizedStudy['availabilityStatus']) {
  switch (status) {
    case 'open_access_full_text':
      return 'border-emerald-200 bg-emerald-50 text-emerald-800';
    case 'abstract_available':
      return 'border-sky-200 bg-sky-50 text-sky-800';
    case 'metadata_only':
      return 'border-amber-200 bg-amber-50 text-amber-800';
  }
}

function getDesignBadgeClass(
  design: NormalizedStudy['evaluation']['studyDesign']
) {
  switch (design) {
    case 'clinical_guideline':
      return 'border-violet-200 bg-violet-50 text-violet-800';
    case 'systematic_review':
      return 'border-teal-200 bg-teal-50 text-teal-800';
    case 'randomized_controlled_trial':
    case 'clinical_trial':
      return 'border-indigo-200 bg-indigo-50 text-indigo-800';
    case 'protocol':
    case 'preprint':
      return 'border-amber-200 bg-amber-50 text-amber-800';
    default:
      return 'border-slate-200 bg-slate-100 text-slate-700';
  }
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
}: StudyCardProps) {
  const [abstractOpen, setAbstractOpen] = useState(false);

  const highlightClass =
    traceabilityRole === 'supporting'
      ? 'border-teal-500 bg-teal-50/20 ring-2 ring-teal-500/30 shadow-md'
      : traceabilityRole === 'contradicting'
        ? 'border-rose-400 bg-rose-50/25 ring-2 ring-rose-500/30 shadow-md'
        : isDimmed
          ? 'border-slate-200/80 bg-white opacity-60 hover:opacity-100'
          : 'border-slate-200/90 bg-white shadow-xs hover:shadow-sm';

  return (
    <Card
      id={`study-${study.id}`}
      onClick={() => onOpenDetail?.(study)}
      className={`scroll-mt-6 border transition-all ${
        onOpenDetail ? 'cursor-pointer' : ''
      } ${highlightClass} ${isFocused ? 'ring-offset-2' : ''}`}
    >
      <CardHeader className="gap-2.5 pb-2">
        {/* Banner de trazabilidad cuando una afirmación está seleccionada */}
        {traceabilityRole && activeClaimId && (
          <div
            className={`flex items-center justify-between rounded-lg px-2.5 py-1 text-xs font-medium ${
              traceabilityRole === 'supporting'
                ? 'bg-emerald-100/80 text-emerald-900'
                : 'bg-rose-100/80 text-rose-900'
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

        {/* Fila superior: Diseño + Disponibilidad */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {citationNumber !== undefined && (
              <Badge className="bg-slate-900 text-white font-mono text-[11px]">
                [{citationNumber}]
              </Badge>
            )}

            <Badge
              variant="outline"
              className={getDesignBadgeClass(study.evaluation.studyDesign)}
            >
              <Tag className="size-3" />
              {study.evaluation.studyDesignLabel}
            </Badge>

            {study.sources.map((src) => (
              <Badge
                key={src}
                variant="secondary"
                className="bg-slate-100 text-slate-600 text-[11px]"
              >
                {src === 'pubmed'
                  ? 'PubMed'
                  : src === 'europe_pmc'
                    ? 'Europe PMC'
                    : 'OpenAlex'}
              </Badge>
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            <Badge
              variant="outline"
              className={getAvailabilityBadgeClass(study.availabilityStatus)}
            >
              {study.availabilityStatus === 'open_access_full_text' ? (
                <LockOpen className="size-3" />
              ) : study.availabilityStatus === 'abstract_available' ? (
                <FileText className="size-3" />
              ) : (
                <BookOpen className="size-3" />
              )}
              {study.availabilityLabel}
            </Badge>
          </div>
        </div>

        {/* Título */}
        <CardTitle className="text-base font-semibold leading-snug text-slate-900">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenDetail?.(study);
            }}
            className="text-left hover:text-teal-800 hover:underline decoration-teal-700/40 underline-offset-2"
          >
            {study.title}
          </button>
        </CardTitle>

        {/* Autores, revista y año */}
        <div className="flex flex-col gap-1 text-xs text-slate-600">
          <p className="leading-relaxed">{formatAuthors(study.authors)}</p>
          <p className="font-medium text-slate-700">
            {study.journal ?? 'Revista no especificada'}
            {study.year ? ` · ${study.year}` : ''}
          </p>
        </div>
      </CardHeader>

      <CardContent className="flex flex-col gap-3 pt-0">
        {/* Identificadores reales */}
        <div
          onClick={(e) => e.stopPropagation()}
          className="flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600"
        >
          <span>
            <strong className="font-medium text-slate-700">PMID:</strong>{' '}
            {study.pmid ? (
              <a
                href={study.pubmedUrl ?? `https://pubmed.ncbi.nlm.nih.gov/${study.pmid}/`}
                target="_blank"
                rel="noopener noreferrer"
                className="font-mono text-teal-700 hover:underline"
              >
                {study.pmid}
              </a>
            ) : (
              <span className="text-slate-400">No disponible</span>
            )}
          </span>

          <span>
            <strong className="font-medium text-slate-700">DOI:</strong>{' '}
            {study.doi ? (
              <a
                href={study.doiUrl ?? `https://doi.org/${study.doi}`}
                target="_blank"
                rel="noopener noreferrer"
                className="font-mono text-teal-700 hover:underline break-all"
              >
                {study.doi}
              </a>
            ) : (
              <span className="text-slate-400">No disponible</span>
            )}
          </span>

          {study.pmcid && (
            <span>
              <strong className="font-medium text-slate-700">PMCID:</strong>{' '}
              <span className="font-mono text-slate-700">{study.pmcid}</span>
            </span>
          )}

          <span className="text-[11px] text-slate-500 sm:ml-auto">
            Alcance leído:{' '}
            <strong className="font-medium text-slate-700">
              {study.consultationScope === 'full_text_open'
                ? 'Texto completo abierto'
                : study.consultationScope === 'abstract_only'
                  ? 'Metadatos + Abstract'
                  : 'Solo metadatos'}
            </strong>
          </span>
        </div>

        {/* Abstract colapsable */}
        {study.hasAbstract ? (
          <div onClick={(e) => e.stopPropagation()}>
            <Collapsible open={abstractOpen} onOpenChange={setAbstractOpen}>
            <div className="flex items-center justify-between gap-2">
              <CollapsibleTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 px-2 text-xs font-medium text-teal-800 hover:bg-teal-50 hover:text-teal-900"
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
                <span className="text-[11px] text-slate-500">
                  Diseño inferido por título/abstract
                </span>
              )}
            </div>

            <CollapsibleContent className="mt-2 rounded-lg border border-slate-200/80 bg-slate-50/70 p-3.5 text-xs leading-relaxed text-slate-700">
              {study.abstractSections.length > 0 ? (
                <div className="flex flex-col gap-2.5">
                  {study.abstractSections.map((sec, idx) => (
                    <div key={idx}>
                      {sec.label && (
                        <span className="mr-1.5 font-semibold uppercase tracking-wide text-slate-900">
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
        className="flex flex-wrap items-center justify-between gap-2 bg-slate-50/60 py-2.5 px-4"
      >
        <span className="text-[11px] text-slate-500">
          Evaluación formal (RoB 2 / AMSTAR 2 / GRADE): sin puntuaciones automáticas
        </span>

        <div className="flex flex-wrap items-center gap-2">
          {onOpenDetail && (
            <Button
              type="button"
              variant="default"
              size="xs"
              onClick={() => onOpenDetail(study)}
              className="bg-teal-700 text-white hover:bg-teal-800"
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
              className="border-emerald-300 bg-emerald-50/70 text-emerald-800 hover:bg-emerald-100"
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
