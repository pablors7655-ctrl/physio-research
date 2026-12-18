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
        className: 'border-emerald-200 bg-emerald-50 text-emerald-800',
      };
    case 'partial_support':
      return {
        label: 'Respaldo parcial',
        className: 'border-sky-200 bg-sky-50 text-sky-800',
      };
    case 'contradictory':
      return {
        label: 'Contradictorio',
        className: 'border-rose-200 bg-rose-50 text-rose-800',
      };
    case 'indirect_evidence':
      return {
        label: 'Evidencia indirecta',
        className: 'border-indigo-200 bg-indigo-50 text-indigo-800',
      };
    case 'insufficient_evidence':
      return {
        label: 'Evidencia insuficiente',
        className: 'border-amber-200 bg-amber-50 text-amber-800',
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

  return (
    <Card className="border border-teal-200/90 bg-white shadow-sm">
      <CardHeader className="border-b border-slate-100 bg-teal-50/40 pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sparkles className="size-4 text-teal-700" />
            <CardTitle className="text-base font-semibold text-slate-900">
              Síntesis Clínica Basada en Evidencia
            </CardTitle>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <Badge
              variant="outline"
              className="border-teal-200 bg-white text-teal-800"
            >
              {synthesis.metadata.studiesAnalyzedCount} estudios analizados
            </Badge>
            <Badge
              variant="outline"
              className="border-sky-200 bg-sky-50 text-sky-800"
            >
              {synthesis.metadata.abstractOnlyCount} solo abstract
            </Badge>
            {synthesis.metadata.fullTextCount > 0 && (
              <Badge
                variant="outline"
                className="border-emerald-200 bg-emerald-50 text-emerald-800"
              >
                {synthesis.metadata.fullTextCount} texto completo
              </Badge>
            )}
            {synthesis.metadata.studiesExcludedMetadataOnlyCount > 0 && (
              <Badge
                variant="outline"
                className="border-amber-200 bg-amber-50 text-amber-800"
              >
                {synthesis.metadata.studiesExcludedMetadataOnlyCount} excluidos
                (solo metadatos)
              </Badge>
            )}
          </div>
        </div>
      </CardHeader>

      <CardContent className="flex flex-col gap-5 pt-4">
        {/* Aviso de alcance e independencia del juicio clínico */}
        <div className="flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50/90 px-3 py-2 text-[11px] leading-relaxed text-slate-700">
          <ShieldAlert className="mt-0.5 size-3.5 shrink-0 text-teal-700" />
          <p>
            <strong>Síntesis asistida para lectura crítica:</strong> diferencia
            evidencia reportada, incertidumbre y contraste estadístico según los
            documentos analizados.{' '}
            <strong>
              No sustituye el juicio clínico profesional del fisioterapeuta ni la
              lectura directa de las fuentes originales.
            </strong>
          </p>
        </div>

        {synthesis.metadata.fullTextCount === 0 && (
          <div className="rounded-lg border border-amber-200 bg-amber-50/80 px-3 py-2 text-[11px] leading-relaxed text-amber-950">
            <strong>Alcance limitado a abstracts:</strong> ninguno de los
            estudios analizados en esta síntesis contó con texto completo
            abierto; verifica muestra, dosificación, efectos e intervalos en los
            artículos originales antes de aplicar conclusiones.
          </div>
        )}

        {/* Bloque 1: 4 secciones clínicas */}
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/35 p-3.5">
            <h3 className="mb-0.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-emerald-900">
              <CheckCircle2 className="size-3.5 text-emerald-700" />
              Qué sabemos (evidencia reportada)
            </h3>
            <p className="mb-1.5 text-[10px] text-emerald-900/75">
              Hallazgos convergentes respaldados directamente por las citas [N].
            </p>
            <p className="text-xs leading-relaxed text-slate-700 whitespace-pre-line">
              {synthesis.clinical_synthesis.what_we_know}
            </p>
          </div>

          <div className="rounded-xl border border-amber-200/80 bg-amber-50/35 p-3.5">
            <h3 className="mb-0.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-amber-900">
              <HelpCircle className="size-3.5 text-amber-700" />
              Qué no sabemos (incertidumbre y lagunas)
            </h3>
            <p className="mb-1.5 text-[10px] text-amber-900/80">
              Vacíos metodológicos, seguimientos cortos o datos no especificados.
            </p>
            <p className="text-xs leading-relaxed text-slate-700 whitespace-pre-line">
              {synthesis.clinical_synthesis.what_we_do_not_know}
            </p>
          </div>

          <div className="rounded-xl border border-rose-200/80 bg-rose-50/30 p-3.5">
            <h3 className="mb-0.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-rose-900">
              <AlertCircle className="size-3.5 text-rose-700" />
              Resultados contradictorios
            </h3>
            <p className="mb-1.5 text-[10px] text-rose-900/75">
              Discrepancias entre estudios, comparadores o subgrupos clínicos.
            </p>
            <p className="text-xs leading-relaxed text-slate-700 whitespace-pre-line">
              {synthesis.clinical_synthesis.contradictory_results}
            </p>
          </div>

          <div className="rounded-xl border border-indigo-200/80 bg-indigo-50/30 p-3.5">
            <h3 className="mb-0.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-indigo-900">
              <Scale className="size-3.5 text-indigo-700" />
              Significación estadística vs. relevancia clínica
            </h3>
            <p className="mb-1.5 text-[10px] text-indigo-900/75">
              Contraste entre valores p, tamaño del efecto, IC y umbral MCID real.
            </p>
            <p className="text-xs leading-relaxed text-slate-700 whitespace-pre-line">
              {synthesis.clinical_synthesis.statistical_vs_clinical_relevance}
            </p>
          </div>
        </div>

        {(synthesis.metadata.guardrailAudit.unverifiedNarrativeStatsFlags?.length ??
          0) > 0 && (
          <div className="rounded-lg border border-amber-200/90 bg-amber-50/60 px-3 py-2 text-[11px] text-amber-900">
            <span className="font-semibold">
              Control de rigor estadístico (bloque narrativo):
            </span>{' '}
            Se neutralizaron{' '}
            {synthesis.metadata.guardrailAudit.unverifiedNarrativeStatsFlags!
              .length}{' '}
            umbral(es) o cifra(s) estadística(s) no verificables literalmente en
            los estudios citados (
            {synthesis.metadata.guardrailAudit.unverifiedNarrativeStatsFlags!
              .map((f) => f.ungroundedTokens.join(', '))
              .join(' · ')}
            ).
          </div>
        )}

        <Separator />

        {/* Bloque 2: Afirmaciones trazables */}
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                <FileSearch className="size-4 text-teal-700" />
                Afirmaciones trazables ({synthesis.claims.length})
              </h3>
              <p className="text-xs text-slate-500">
                Haz clic en una afirmación o en sus badges{' '}
                <span className="font-mono font-medium">[1]</span>,{' '}
                <span className="font-mono font-medium">[2]</span> para resaltar
                los estudios correspondientes en la lista inferior.
              </p>
            </div>

            {selectedClaim && (
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={() => onSelectClaim(null)}
                className="text-xs"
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
                  className={`rounded-xl border p-3.5 text-left transition-all ${
                    isSelected
                      ? 'border-teal-600 bg-teal-50/40 ring-2 ring-teal-600/20'
                      : 'border-slate-200/90 bg-slate-50/50 hover:border-teal-300 hover:bg-white'
                  }`}
                >
                  {/* Fila superior: badges + citas separadas del botón principal para accesibilidad sin controles anidados */}
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge className="bg-slate-900 text-white font-mono text-[11px]">
                        {claim.claim_id}
                      </Badge>
                      <Badge variant="outline" className={relBadge.className}>
                        {relBadge.label}
                      </Badge>
                      <Badge
                        variant="outline"
                        className="border-slate-200 bg-white text-slate-700 text-[11px]"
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
                            className="inline-flex items-center rounded-md border border-emerald-300 bg-emerald-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-emerald-800 transition-colors hover:bg-emerald-200"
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
                            className="inline-flex items-center rounded-md border border-rose-300 bg-rose-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-rose-800 transition-colors hover:bg-rose-200"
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
                    className="w-full cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700/40 rounded"
                  >
                    <p className="text-sm font-medium leading-snug text-slate-900">
                      {claim.claim_text}
                    </p>
                    <span className="mt-1 inline-block text-[11px] font-medium text-teal-800">
                      {isSelected
                        ? 'Ocultar trazabilidad y quitar resaltado'
                        : 'Ver justificación, incertidumbre y estudios vinculados'}
                    </span>
                  </button>

                  {/* Detalle de trazabilidad al seleccionar */}
                  {isSelected && (
                    <div className="mt-3 flex flex-col gap-2.5 rounded-lg border border-teal-200 bg-white p-3 text-xs">
                      <div>
                        <span className="font-semibold text-slate-800">
                          Justificación de trazabilidad:{' '}
                        </span>
                        <span className="text-slate-700">
                          {claim.explanation}
                        </span>
                      </div>

                      <div>
                        <span className="font-semibold text-slate-800">
                          Certeza y limitaciones:{' '}
                        </span>
                        <span className="text-slate-600">
                          {claim.confidence_or_uncertainty}
                        </span>
                      </div>

                      {claim.source_sections &&
                        claim.source_sections.length > 0 && (
                          <div>
                            <span className="font-semibold text-slate-800">
                              Secciones de texto completo:{' '}
                            </span>
                            <span className="text-slate-700">
                              {claim.source_sections.join(', ')}
                            </span>
                          </div>
                        )}

                      {claim.evidence_excerpt && (
                        <div className="rounded border-l-2 border-teal-400 bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-600">
                          <span className="font-semibold text-slate-700">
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
                                  className="flex items-start gap-2 rounded-md border border-emerald-200/80 bg-emerald-50/40 px-2.5 py-1.5 text-left text-[11px] text-slate-800 hover:bg-emerald-100/60"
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
                                  className="flex items-start gap-2 rounded-md border border-rose-200/80 bg-rose-50/40 px-2.5 py-1.5 text-left text-[11px] text-slate-800 hover:bg-rose-100/60"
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
