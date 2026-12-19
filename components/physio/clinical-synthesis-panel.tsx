'use client';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';
import type {
  EvidenceRelationship,
  SourceLocation,
  SynthesisResponsePayload,
  TraceableClaim,
} from '@/lib/synthesis/schema';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  FileSearch,
  HelpCircle,
  Scale,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';

interface ClinicalSynthesisPanelProps {
  synthesis: SynthesisResponsePayload;
  selectedClaimId: string | null;
  onSelectClaim: (claim: TraceableClaim | null) => void;
  onJumpToStudy: (studyId: string, claim: TraceableClaim) => void;
}

function getRelationshipBadge(rel: EvidenceRelationship) {
  switch (rel) {
    case 'direct_support':
      return {
        label: 'Respaldo directo',
        className: 'rounded border-emerald-200 bg-emerald-50/50 text-emerald-800',
      };
    case 'partial_support':
      return {
        label: 'Respaldo parcial',
        className: 'rounded border-slate-200 bg-slate-50 text-slate-700',
      };
    case 'contradictory':
      return {
        label: 'Contradictorio',
        className: 'rounded border-rose-200 bg-rose-50/50 text-rose-800',
      };
    case 'indirect_evidence':
      return {
        label: 'Evidencia indirecta',
        className: 'rounded border-slate-200 bg-white text-slate-600',
      };
    case 'insufficient_evidence':
      return {
        label: 'Evidencia insuficiente',
        className: 'rounded border-amber-200 bg-amber-50/50 text-amber-800',
      };
  }
}

function getSourceLocationLabel(loc: SourceLocation): string {
  switch (loc) {
    case 'abstract':
      return 'Origen: Abstract';
    case 'full_text':
      return 'Origen: Texto completo';
    case 'abstract_and_full_text':
      return 'Origen: Abstract y texto completo';
  }
}

export function ClinicalSynthesisPanel({
  synthesis,
  selectedClaimId,
  onSelectClaim,
  onJumpToStudy,
}: ClinicalSynthesisPanelProps) {
  const citationByStudyId = new Map(
    synthesis.study_citations.map((ref) => [ref.studyId, ref])
  );

  const selectedClaim =
    synthesis.claims.find((c) => c.claim_id === selectedClaimId) ?? null;

  const synthesisSections = [
    {
      key: 'what_we_know',
      title: 'Qué sabemos (evidencia reportada)',
      subtitle:
        'Hallazgos convergentes respaldados directamente por las citas [N].',
      content: synthesis.clinical_synthesis.what_we_know,
      borderClass: 'border-l-emerald-600',
      icon: <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-emerald-700" />,
      titleClass: 'text-emerald-900',
    },
    {
      key: 'what_we_do_not_know',
      title: 'Qué no sabemos (incertidumbre y lagunas)',
      subtitle:
        'Vacíos metodológicos, seguimientos cortos o datos no especificados.',
      content: synthesis.clinical_synthesis.what_we_do_not_know,
      borderClass: 'border-l-amber-500',
      icon: <HelpCircle className="mt-0.5 size-3.5 shrink-0 text-amber-700" />,
      titleClass: 'text-amber-950',
    },
    {
      key: 'contradictory_results',
      title: 'Resultados contradictorios',
      subtitle:
        'Discrepancias entre estudios, comparadores o subgrupos clínicos.',
      content: synthesis.clinical_synthesis.contradictory_results,
      borderClass: 'border-l-rose-600',
      icon: <AlertCircle className="mt-0.5 size-3.5 shrink-0 text-rose-700" />,
      titleClass: 'text-rose-900',
    },
    {
      key: 'statistical_vs_clinical_relevance',
      title: 'Significación estadística vs. relevancia clínica',
      subtitle:
        'Contraste entre valores p, tamaño del efecto, IC y umbral MCID real.',
      content: synthesis.clinical_synthesis.statistical_vs_clinical_relevance,
      borderClass: 'border-l-slate-700',
      icon: <Scale className="mt-0.5 size-3.5 shrink-0 text-slate-700" />,
      titleClass: 'text-slate-900',
    },
  ];

  return (
    <Card className="gap-0 rounded-lg border border-slate-200 bg-white py-0 ring-0">
      <CardHeader className="border-b border-slate-200 bg-white px-5 py-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Sparkles className="size-4 shrink-0 text-[#0F5E59]" />
            <CardTitle className="text-lg font-semibold tracking-tight text-slate-900">
              Síntesis Clínica Basada en Evidencia
            </CardTitle>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-[11px] tabular-nums">
            <Badge
              variant="outline"
              className="rounded border-slate-200 bg-slate-50 text-slate-700"
            >
              Top {synthesis.metadata.studiesAnalyzedCount} elegibles
              analizados (máx. 15)
            </Badge>
            <Badge
              variant="outline"
              className="rounded border-slate-200 bg-white text-slate-600"
            >
              {synthesis.metadata.abstractOnlyCount} solo abstract
            </Badge>
            {synthesis.metadata.fullTextCount > 0 && (
              <Badge
                variant="outline"
                className="rounded border-emerald-200 bg-emerald-50/50 text-emerald-800"
              >
                {synthesis.metadata.fullTextCount} texto completo
              </Badge>
            )}
            {synthesis.metadata.studiesExcludedMetadataOnlyCount > 0 && (
              <Badge
                variant="outline"
                className="rounded border-amber-200 bg-amber-50/50 text-amber-800"
              >
                {synthesis.metadata.studiesExcludedMetadataOnlyCount} excluidos
                (solo metadatos)
              </Badge>
            )}
          </div>
        </div>
      </CardHeader>

      <CardContent className="flex flex-col gap-5 px-5 py-5">
        {/* Avisos superiores de alcance e independencia del juicio clínico */}
        <div className="flex flex-col gap-2">
          <div className="flex items-start gap-2.5 rounded-md border border-slate-200 border-l-2 border-l-[#0F5E59] bg-slate-50/60 px-3.5 py-2.5 text-[12px] leading-relaxed text-slate-700">
            <ShieldAlert className="mt-0.5 size-3.5 shrink-0 text-[#0F5E59]" />
            <p>
              <strong className="font-medium text-slate-900">
                Síntesis asistida para lectura crítica:
              </strong>{' '}
              diferencia evidencia reportada, incertidumbre y contraste
              estadístico según los documentos analizados.{' '}
              <strong className="font-medium text-slate-900">
                No sustituye el juicio clínico profesional del fisioterapeuta ni
                la lectura directa de las fuentes originales.
              </strong>
            </p>
          </div>

          {synthesis.metadata.fullTextCount === 0 && (
            <div className="rounded-md border border-amber-200/90 border-l-2 border-l-amber-500 bg-amber-50/40 px-3.5 py-2.5 text-[12px] leading-relaxed text-amber-950">
              <strong className="font-medium">
                Alcance limitado a abstracts:
              </strong>{' '}
              ninguno de los estudios analizados en esta síntesis contó con texto
              completo abierto; verifica muestra, dosificación, efectos e
              intervalos en los artículos originales antes de aplicar
              conclusiones.
            </div>
          )}
        </div>

        {/* Bloque 1: 4 paneles rectangulares horizontales apilados */}
        <div className="flex flex-col divide-y divide-slate-200 overflow-hidden rounded-lg border border-slate-200 bg-white">
          {synthesisSections.map((section) => (
            <section
              key={section.key}
              className={`grid grid-cols-1 gap-3 border-l-[3px] px-4 py-4 md:grid-cols-[220px_minmax(0,1fr)] md:gap-6 md:px-5 lg:grid-cols-[250px_minmax(0,1fr)] ${section.borderClass}`}
            >
              <div className="flex flex-col gap-1">
                <h3
                  className={`flex items-start gap-2 text-[11px] font-semibold uppercase leading-snug tracking-[0.05em] ${section.titleClass}`}
                >
                  {section.icon}
                  <span>{section.title}</span>
                </h3>
                <p className="pl-[22px] text-[11px] leading-relaxed text-slate-500">
                  {section.subtitle}
                </p>
              </div>

              <div className="min-w-0">
                <p className="max-w-[72ch] whitespace-pre-line text-sm leading-[1.68] text-slate-700">
                  {section.content}
                </p>
              </div>
            </section>
          ))}
        </div>

        {(synthesis.metadata.guardrailAudit.unverifiedNarrativeStatsFlags?.length ??
          0) > 0 && (
          <div className="rounded-md border border-amber-200/90 border-l-2 border-l-amber-600 bg-amber-50/40 px-3.5 py-2.5 text-[12px] leading-relaxed text-amber-950">
            <span className="font-semibold">
              Control de rigor estadístico (bloque narrativo):
            </span>{' '}
            Se neutralizaron{' '}
            <span className="tabular-nums">
              {synthesis.metadata.guardrailAudit.unverifiedNarrativeStatsFlags!
                .length}
            </span>{' '}
            umbral(es) o cifra(s) estadística(s) no verificables literalmente en
            los estudios citados (
            <span className="font-mono text-[11px]">
              {synthesis.metadata.guardrailAudit.unverifiedNarrativeStatsFlags!
                .map((f) => f.ungroundedTokens.join(', '))
                .join(' · ')}
            </span>
            ).
          </div>
        )}

        <Separator />

        {/* Bloque 2: Afirmaciones trazables */}
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                <FileSearch className="size-4 text-[#0F5E59]" />
                Afirmaciones trazables ({synthesis.claims.length})
              </h3>
              <p className="text-xs text-slate-500">
                La síntesis y la numeración{' '}
                <span className="font-mono font-medium text-slate-700">
                  [1]
                </span>
                –
                <span className="font-mono font-medium text-slate-700">
                  [{synthesis.metadata.studiesAnalyzedCount}]
                </span>{' '}
                cubren únicamente los{' '}
                <strong className="font-medium text-slate-700">
                  top 15 estudios elegibles por relevancia
                </strong>{' '}
                (se excluyen protocolos y registros solo metadatos). Haz clic en
                una afirmación o en sus badges para resaltar los estudios
                correspondientes en la lista inferior.
              </p>
            </div>

            {selectedClaim && (
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={() => onSelectClaim(null)}
                className="border-slate-200 text-xs text-slate-700"
              >
                <X className="size-3" />
                Quitar resaltado ({selectedClaim.claim_id})
              </Button>
            )}
          </div>

          <div className="flex flex-col gap-2.5">
            {synthesis.claims.map((claim) => {
              const isSelected = selectedClaimId === claim.claim_id;
              const relBadge = getRelationshipBadge(claim.evidence_relationship);

              return (
                <article
                  key={claim.claim_id}
                  className={`rounded-lg border p-3.5 text-left transition-colors ${
                    isSelected
                      ? 'border-slate-200 border-l-[3px] border-l-[#0F5E59] bg-slate-50/70 ring-1 ring-[#0F5E59]/20'
                      : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/40'
                  }`}
                >
                  {/* Fila superior: badges + citas separadas del botón principal para accesibilidad sin controles anidados */}
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge className="rounded bg-slate-900 px-1.5 font-mono text-[11px] text-white">
                        {claim.claim_id}
                      </Badge>
                      <Badge variant="outline" className={relBadge.className}>
                        {relBadge.label}
                      </Badge>
                      <Badge
                        variant="outline"
                        className="rounded border-slate-200 bg-white text-slate-600 text-[11px]"
                      >
                        <BookOpen className="size-3" />
                        {getSourceLocationLabel(claim.source_location)}
                      </Badge>
                    </div>

                    {/* Badges clicables de cita [1], [2] */}
                    <div
                      aria-label={`Estudios citados en ${claim.claim_id}`}
                      className="flex flex-wrap items-center gap-1"
                    >
                      {claim.supporting_study_ids.map((id) => {
                        const ref = citationByStudyId.get(id);
                        const label = ref ? `[${ref.citationNumber}]` : id;
                        return (
                          <button
                            key={`sup-${id}`}
                            type="button"
                            title={
                              ref
                                ? `Respalda: ${ref.title}`
                                : `Respalda: ${id}`
                            }
                            aria-label={
                              ref
                                ? `Ir al estudio ${label} que respalda ${claim.claim_id}: ${ref.title}`
                                : `Ir al estudio ${id}`
                            }
                            onClick={() => onJumpToStudy(id, claim)}
                            className="inline-flex items-center rounded border border-emerald-200 bg-emerald-50/60 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-emerald-800 transition-colors hover:bg-emerald-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F5E59]/40"
                          >
                            {label}
                          </button>
                        );
                      })}

                      {claim.contradicting_study_ids.map((id) => {
                        const ref = citationByStudyId.get(id);
                        const label = ref
                          ? `[${ref.citationNumber}] contra`
                          : `${id} contra`;
                        return (
                          <button
                            key={`con-${id}`}
                            type="button"
                            title={
                              ref
                                ? `Contradice: ${ref.title}`
                                : `Contradice: ${id}`
                            }
                            aria-label={
                              ref
                                ? `Ir al estudio ${label} que contradice ${claim.claim_id}: ${ref.title}`
                                : `Ir al estudio ${id}`
                            }
                            onClick={() => onJumpToStudy(id, claim)}
                            className="inline-flex items-center rounded border border-rose-200 bg-rose-50/60 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-rose-800 transition-colors hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/40"
                          >
                            {label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Botón accesible para desplegar trazabilidad y resaltar estudios */}
                  <button
                    type="button"
                    aria-expanded={isSelected}
                    onClick={() => onSelectClaim(isSelected ? null : claim)}
                    className="w-full cursor-pointer rounded-xs text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F5E59]/40"
                  >
                    <p className="max-w-[76ch] text-sm font-medium leading-snug text-slate-900">
                      {claim.claim_text}
                    </p>
                    <span className="mt-1 inline-block text-[11px] font-medium text-[#0F5E59]">
                      {isSelected
                        ? 'Ocultar trazabilidad y quitar resaltado'
                        : 'Ver justificación, incertidumbre y estudios vinculados'}
                    </span>
                  </button>

                  {/* Detalle de trazabilidad al seleccionar */}
                  {isSelected && (
                    <div className="mt-3 flex flex-col gap-2.5 rounded-md border border-slate-200 bg-white p-3.5 text-xs leading-relaxed">
                      <div>
                        <span className="font-semibold text-slate-900">
                          Justificación de trazabilidad:{' '}
                        </span>
                        <span className="text-slate-700">
                          {claim.explanation}
                        </span>
                      </div>

                      <div>
                        <span className="font-semibold text-slate-900">
                          Certeza y limitaciones:{' '}
                        </span>
                        <span className="text-slate-600">
                          {claim.confidence_or_uncertainty}
                        </span>
                      </div>

                      {claim.source_sections &&
                        claim.source_sections.length > 0 && (
                          <div>
                            <span className="font-semibold text-slate-900">
                              Secciones de texto completo:{' '}
                            </span>
                            <span className="text-slate-700">
                              {claim.source_sections.join(', ')}
                            </span>
                          </div>
                        )}

                      {claim.evidence_excerpt && (
                        <div className="border-l-2 border-[#0F5E59]/50 bg-slate-50/70 px-3 py-2 text-[11px] text-slate-600">
                          <span className="font-semibold text-slate-800">
                            Fragmento verificado:{' '}
                          </span>
                          &ldquo;{claim.evidence_excerpt}&rdquo;
                        </div>
                      )}

                      {claim.supporting_study_ids.length > 0 && (
                        <div className="flex flex-col gap-1">
                          <span className="font-semibold text-emerald-800">
                            Estudios que respaldan ({claim.supporting_study_ids.length}):
                          </span>
                          <div className="flex flex-col gap-1">
                            {claim.supporting_study_ids.map((id) => {
                              const ref = citationByStudyId.get(id);
                              return (
                                <button
                                  key={`detail-sup-${id}`}
                                  type="button"
                                  onClick={() => onJumpToStudy(id, claim)}
                                  className="flex items-start gap-2 rounded border border-slate-200 bg-slate-50/60 px-2.5 py-1.5 text-left text-[11px] text-slate-800 transition-colors hover:border-emerald-300 hover:bg-emerald-50/50"
                                >
                                  <span className="font-mono font-semibold text-emerald-800">
                                    {ref ? `[${ref.citationNumber}]` : id}
                                  </span>
                                  <span className="flex-1 line-clamp-1">
                                    {ref?.title ?? id}
                                  </span>
                                  <span className="shrink-0 text-slate-500">
                                    {ref?.consultationScope === 'full_text_open'
                                      ? 'Texto completo'
                                      : 'Abstract'}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {claim.contradicting_study_ids.length > 0 && (
                        <div className="flex flex-col gap-1">
                          <span className="font-semibold text-rose-800">
                            Estudios que contradicen (
                            {claim.contradicting_study_ids.length}):
                          </span>
                          <div className="flex flex-col gap-1">
                            {claim.contradicting_study_ids.map((id) => {
                              const ref = citationByStudyId.get(id);
                              return (
                                <button
                                  key={`detail-con-${id}`}
                                  type="button"
                                  onClick={() => onJumpToStudy(id, claim)}
                                  className="flex items-start gap-2 rounded border border-slate-200 bg-slate-50/60 px-2.5 py-1.5 text-left text-[11px] text-slate-800 transition-colors hover:border-rose-300 hover:bg-rose-50/50"
                                >
                                  <span className="font-mono font-semibold text-rose-800">
                                    {ref ? `[${ref.citationNumber}]` : id}
                                  </span>
                                  <span className="flex-1 line-clamp-1">
                                    {ref?.title ?? id}
                                  </span>
                                  <span className="shrink-0 text-slate-500">
                                    {ref?.consultationScope === 'full_text_open'
                                      ? 'Texto completo'
                                      : 'Abstract'}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
