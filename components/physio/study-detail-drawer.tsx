'use client';

import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import { Separator } from '@/components/ui/separator';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import {
  buildAssistedCriticalAppraisalScaffold,
} from '@/lib/evaluation';
import {
  extractClinicalSheet,
  NOT_SPECIFIED_LABEL,
} from '@/lib/retrieval/clinical-sheet';
import type {
  ClinicalSheetField,
  ClinicalStudySheet,
  CriticalAppraisalFrameworkSlot,
  FullTextProvenance,
  FullTextSection,
  NormalizedStudy,
} from '@/lib/types';
import {
  AlertTriangle,
  BookOpen,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  ExternalLink,
  FileText,
  Loader2,
  LockOpen,
  ShieldAlert,
} from 'lucide-react';

interface StudyDetailDrawerProps {
  searchId?: string;
  study: NormalizedStudy | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  fullTextSections: FullTextSection[];
  onFullTextLoaded: (studyId: string, sections: FullTextSection[]) => void;
}

function getAnalyzedBadge(scope: ClinicalStudySheet['analyzedScope']) {
  switch (scope) {
    case 'Texto completo':
      return {
        className: 'border-emerald-300 bg-emerald-50 text-emerald-900',
        icon: <LockOpen className="size-3.5" />,
      };
    case 'Texto completo parcial':
      return {
        className: 'border-amber-300 bg-amber-50 text-amber-900',
        icon: <FileText className="size-3.5" />,
      };
    case 'Abstract':
      return {
        className: 'border-sky-300 bg-sky-50 text-sky-900',
        icon: <FileText className="size-3.5" />,
      };
    case 'Metadatos':
      return {
        className: 'border-amber-300 bg-amber-50 text-amber-900',
        icon: <BookOpen className="size-3.5" />,
      };
  }
}

function SheetFieldBlock({
  label,
  field,
}: {
  label: string;
  field: ClinicalSheetField;
}) {
  return (
    <div className="rounded-md border border-slate-200 bg-white p-3">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-xs font-semibold text-slate-900">{label}</h4>
        {field.specified && (
          <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
            {field.extractedFrom === 'full_text' ? 'Texto completo' : 'Abstract'}
            {field.sectionHeading ? ` · ${field.sectionHeading}` : ''}
          </span>
        )}
      </div>
      <p
        className={`text-xs leading-[1.6] ${
          field.specified ? 'text-slate-700' : 'italic text-slate-400'
        }`}
      >
        {field.value}
      </p>
      {field.specified && field.sourceExcerpt && (
        <p className="mt-1.5 border-l-2 border-[#0F5E59]/40 pl-2 text-[11px] leading-snug text-slate-500">
          <span className="font-medium text-slate-600">Fragmento original: </span>
          &ldquo;{field.sourceExcerpt}&rdquo;
        </p>
      )}
    </div>
  );
}

function getEvidenceSourceLabel(
  source?: CriticalAppraisalFrameworkSlot['evidenceSource']
): string {
  switch (source) {
    case 'full_text_open':
      return 'Fuente: texto completo abierto';
    case 'abstract_only':
      return 'Fuente: solo abstract';
    case 'metadata_only':
      return 'Fuente: solo metadatos';
    default:
      return 'Fuente: sin contenido analizado';
  }
}

function getHumanReviewStatusLabel(
  status?: CriticalAppraisalFrameworkSlot['humanReviewStatus']
): string {
  switch (status) {
    case 'human_verified':
      return 'Verificado por clínico';
    case 'in_review':
      return 'En revisión humana';
    default:
      return 'Pendiente de revisión humana';
  }
}

function FrameworkCard({ slot }: { slot: CriticalAppraisalFrameworkSlot }) {
  const [domainsOpen, setDomainsOpen] = useState(slot.applicableToDesign);
  const cuesDetectedCount = slot.domains.filter((d) => Boolean(d.sourceCue)).length;

  return (
    <div
      className={`rounded-md border p-3 ${
        slot.applicableToDesign
          ? 'border-slate-200 border-l-[3px] border-l-[#0F5E59] bg-white'
          : 'border-slate-200/80 bg-slate-50/60 opacity-85'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="text-xs font-semibold text-slate-900">
            {slot.framework}
          </span>
          <span className="ml-2 text-[11px] text-slate-500">
            ({slot.targetDesignDescription})
          </span>
        </div>

        <Badge
          variant="outline"
          className={
            slot.humanReviewStatus === 'human_verified'
              ? 'border-emerald-200 bg-emerald-50/60 text-emerald-800 text-[10px]'
              : slot.applicableToDesign
                ? 'border-amber-200 bg-amber-50/60 text-amber-800 text-[10px]'
                : 'border-slate-200 bg-white text-slate-600 text-[10px]'
          }
        >
          {slot.applicableToDesign
            ? `${getHumanReviewStatusLabel(slot.humanReviewStatus)} · Sin juicio definitivo`
            : 'No aplicable · Sin evaluar'}
        </Badge>
      </div>

      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px] text-slate-600">
        <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5">
          {getEvidenceSourceLabel(slot.evidenceSource)}
        </span>
        {slot.applicableToDesign && (
          <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5">
            Indicios asistidos: {cuesDetectedCount}/{slot.domains.length}
          </span>
        )}
      </div>

      <p className="mt-1.5 text-[11px] leading-relaxed text-slate-600">
        {slot.uncertaintyNote ?? slot.note}
      </p>

      <Collapsible open={domainsOpen} onOpenChange={setDomainsOpen}>
        <CollapsibleTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className="mt-2 h-6 px-1.5 text-[11px] text-slate-600 hover:bg-slate-100 hover:text-slate-900"
            />
          }
        >
          {domainsOpen ? (
            <>
              <ChevronUp className="size-3" />
              Ocultar dominios preparados ({slot.domains.length})
            </>
          ) : (
            <>
              <ChevronDown className="size-3" />
              Ver dominios preparados ({slot.domains.length})
            </>
          )}
        </CollapsibleTrigger>

        <CollapsibleContent className="mt-2 flex flex-col gap-1.5">
          {slot.domains.map((domain) => (
            <div
              key={domain.id}
              className="flex flex-col gap-1 rounded border border-slate-200/80 bg-slate-50/50 px-2.5 py-1.5 text-[11px]"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-700">
                  <strong className="font-mono text-slate-900">{domain.id}:</strong>{' '}
                  {domain.name}
                </span>
                <span className="shrink-0 font-mono text-[10px] text-amber-800">
                  {domain.judgment === 'not_assessed'
                    ? 'Sin evaluar (pendiente)'
                    : domain.judgment}
                </span>
              </div>
              {domain.sourceCue && (
                <p className="border-l-2 border-[#0F5E59]/40 pl-2 text-[10px] leading-snug text-slate-600">
                  <span className="font-semibold text-slate-700">
                    Indicio literal
                    {domain.sourceSection ? ` (${domain.sourceSection})` : ''}:{' '}
                  </span>
                  &ldquo;{domain.sourceCue}&rdquo;
                </p>
              )}
              {(domain.rationale || domain.uncertaintyNote) && (
                <p className="text-[10px] leading-snug text-slate-500">
                  {domain.rationale ?? domain.uncertaintyNote}
                </p>
              )}
            </div>
          ))}
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}

export function StudyDetailDrawer({
  searchId,
  study,
  open,
  onOpenChange,
  fullTextSections,
  onFullTextLoaded,
}: StudyDetailDrawerProps) {
  const [loadingFullText, setLoadingFullText] = useState(false);
  const [fullTextError, setFullTextError] = useState<string | null>(null);
  const [localProvenanceById, setLocalProvenanceById] = useState<
    Record<string, FullTextProvenance>
  >({});
  const [rawTextOpen, setRawTextOpen] = useState(false);

  if (!study) return null;

  const activeProvenance =
    localProvenanceById[study.id] ?? study.fullTextProvenance;
  const studyWithProvenance: NormalizedStudy = activeProvenance
    ? { ...study, fullTextProvenance: activeProvenance }
    : study;

  const sheet = extractClinicalSheet(studyWithProvenance, fullTextSections);
  const analyzedBadge = getAnalyzedBadge(sheet.analyzedScope);

  const canLoadFullText =
    Boolean(searchId) &&
    study.consultationScope !== 'full_text_open' &&
    (Boolean(study.pmcid) ||
      Boolean(study.pmid) ||
      Boolean(study.doi) ||
      study.openAccess.isOpenAccess ||
      study.openAccess.pmcOpenAccess);

  const handleLoadFullText = async () => {
    if (!searchId) return;
    setLoadingFullText(true);
    setFullTextError(null);

    try {
      const res = await fetch('/api/studies/fulltext', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          searchId,
          studyId: study.id,
        }),
      });

      const data = (await res.json()) as {
        sections?: FullTextSection[];
        provenance?: FullTextProvenance;
        error?: string;
      };

      if (data.provenance) {
        setLocalProvenanceById((prev) => ({
          ...prev,
          [study.id]: data.provenance!,
        }));
      }

      if (!res.ok || !data.sections) {
        setFullTextError(
          data.error ?? 'No se pudo cargar el texto completo abierto.'
        );
        return;
      }

      onFullTextLoaded(study.id, data.sections);
    } catch {
      setFullTextError(
        'Error de conexión al recuperar el texto completo XML desde Europe PMC.'
      );
    } finally {
      setLoadingFullText(false);
    }
  };

  const assistedAppraisal = buildAssistedCriticalAppraisalScaffold(
    studyWithProvenance,
    fullTextSections
  );
  const frameworks: CriticalAppraisalFrameworkSlot[] = [
    assistedAppraisal.rob2,
    assistedAppraisal.robinsI,
    assistedAppraisal.amstar2,
    assistedAppraisal.grade,
  ];

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="w-full overflow-y-auto sm:max-w-2xl p-0"
      >
        <div className="flex flex-col gap-5 p-6">
          <SheetHeader className="gap-3 p-0 text-left">
            {/* Badge prominente de qué se ha analizado */}
            <div className="flex flex-wrap items-center gap-2 pr-8">
              <Badge
                variant="outline"
                className={`px-2.5 py-1 text-xs font-semibold ${analyzedBadge.className}`}
              >
                {analyzedBadge.icon}
                Analizado: {sheet.analyzedScope}
              </Badge>

              <Badge
                variant="outline"
                className="border-slate-200 bg-slate-100 text-slate-800 text-xs"
              >
                {study.evaluation.studyDesignLabel}
              </Badge>
            </div>

            <SheetTitle className="text-base font-semibold leading-snug text-slate-900">
              {study.title}
            </SheetTitle>

            <SheetDescription className="text-xs leading-relaxed text-slate-600">
              {study.authors.length > 0
                ? study.authors.join(', ')
                : 'Autores no especificados en metadatos'}
            </SheetDescription>
          </SheetHeader>

          {/* Metadatos verificados */}
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 text-xs">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div>
                <span className="font-medium text-slate-600">Revista: </span>
                <span className="text-slate-800">
                  {study.journal ?? 'No especificada'}
                </span>
              </div>
              <div>
                <span className="font-medium text-slate-600">Año: </span>
                <span className="tabular-nums text-slate-800">
                  {study.year ?? 'No especificado'}
                </span>
              </div>
              <div>
                <span className="font-medium text-slate-600">PMID: </span>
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
              </div>
              <div>
                <span className="font-medium text-slate-600">DOI: </span>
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
              </div>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-200/80 pt-2.5">
              <Button
                nativeButton={false}
                variant="outline"
                size="xs"
                className="border-slate-200 bg-white text-slate-700"
                render={
                  <a
                    href={study.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  />
                }
              >
                Enlace original
                <ExternalLink className="size-3" />
              </Button>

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
                  Abrir texto completo OA
                  <ExternalLink className="size-3" />
                </Button>
              )}

              {canLoadFullText && (
                <Button
                  type="button"
                  size="xs"
                  disabled={loadingFullText}
                  onClick={() => void handleLoadFullText()}
                  className="bg-[#0F5E59] text-white hover:bg-[#0B4A46]"
                >
                  {loadingFullText ? (
                    <>
                      <Loader2 className="size-3 animate-spin" />
                      Cargando texto completo...
                    </>
                  ) : (
                    <>
                      <LockOpen className="size-3" />
                      {study.pmcid
                        ? `Cargar texto completo XML (${study.pmcid})`
                        : 'Verificar y cargar texto completo OA'}
                    </>
                  )}
                </Button>
              )}
            </div>

            {activeProvenance && (
              <div className="mt-2.5 rounded border border-slate-200 bg-white px-2.5 py-2 text-[11px] text-slate-600">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-800">
                    Procedencia documental: {activeProvenance.status}
                  </span>
                  {activeProvenance.pmcid && (
                    <span className="font-mono text-[10px] text-slate-500">
                      {activeProvenance.pmcid} ·{' '}
                      {activeProvenance.verifiedIds.identityVerified
                        ? 'Identidad JATS verificada'
                        : 'Sin verificación XML'}
                    </span>
                  )}
                </div>
                {activeProvenance.sectionCount > 0 && (
                  <p className="mt-0.5 text-[10px] text-slate-500">
                    Fuente:{' '}
                    {activeProvenance.source === 'ncbi_pmc'
                      ? 'NCBI PMC (fallback legal)'
                      : activeProvenance.source === 'pmc_resolved'
                        ? 'Europe PMC (PMCID resuelto)'
                        : 'Europe PMC'}
                    {activeProvenance.cacheHit ? ' · Caché verificado' : ''} ·
                    Secciones extraídas: {activeProvenance.sectionCount} (
                    {activeProvenance.tableCount} tablas)
                  </p>
                )}
                {activeProvenance.failureReason && (
                  <p className="mt-1 text-[10px] text-amber-800">
                    {activeProvenance.failureReason}
                  </p>
                )}
              </div>
            )}

            {fullTextError && (
              <div className="mt-2 flex items-start gap-1.5 rounded border border-red-200 bg-red-50 p-2 text-[11px] text-red-800">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                <span>{fullTextError}</span>
              </div>
            )}
          </div>

          <Separator />

          {/* Ficha clínica extraída */}
          <section className="flex flex-col gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Ficha clínica estructurada (14 campos)
              </h3>
              <p className="text-[11px] text-slate-500">
                Extraída estrictamente del texto disponible ({sheet.analyzedScope}
                ). Los campos sin dato literal aparecen como &ldquo;
                {NOT_SPECIFIED_LABEL}&rdquo;.
              </p>
            </div>

            <div className="rounded-md border border-slate-200 bg-slate-50/60 p-3">
              <h4 className="mb-1 text-xs font-semibold text-slate-900">
                Diseño del estudio
              </h4>
              <p className="text-xs text-slate-700">
                {study.evaluation.studyDesignLabel}
                <span className="ml-2 text-[11px] text-slate-500">
                  (Base:{' '}
                  {study.evaluation.classificationBasis ===
                  'official_publication_type'
                    ? 'tipo de publicación oficial'
                    : study.evaluation.classificationBasis ===
                        'title_abstract_cue'
                      ? 'indicio explícito en título/abstract'
                      : 'datos insuficientes'}
                  )
                </span>
              </p>
            </div>

            <SheetFieldBlock label="1. Objetivos" field={sheet.objectives} />
            <SheetFieldBlock
              label="2. Detalle del diseño en el texto"
              field={sheet.studyDesignDetails}
            />
            <SheetFieldBlock
              label="3. Participantes"
              field={sheet.sampleCharacteristics}
            />
            <SheetFieldBlock
              label="4. Criterios de inclusión"
              field={sheet.inclusionCriteria}
            />
            <SheetFieldBlock label="5. Intervenciones" field={sheet.intervention} />
            <SheetFieldBlock label="6. Comparadores" field={sheet.comparator} />
            <SheetFieldBlock
              label="7. Duración del seguimiento"
              field={sheet.followUpDuration}
            />
            <SheetFieldBlock
              label="8. Variables principales"
              field={sheet.primaryOutcomes}
            />
            <SheetFieldBlock label="9. Resultados" field={sheet.mainResults} />
            <SheetFieldBlock
              label="10. Tamaños del efecto"
              field={sheet.effectSizes}
            />
            <SheetFieldBlock
              label="11. Intervalos de confianza"
              field={sheet.confidenceIntervals}
            />
            <SheetFieldBlock
              label="12. Limitaciones"
              field={sheet.reportedLimitations}
            />
            <SheetFieldBlock
              label="13. Eventos adversos"
              field={sheet.adverseEvents}
            />
            <SheetFieldBlock
              label="14. Conclusiones de los autores"
              field={sheet.authorsConclusions}
            />
          </section>

          <Separator />

          {/* Evaluación metodológica */}
          <section className="flex flex-col gap-3">
            <div className="flex items-center gap-2">
              <ClipboardCheck className="size-4 text-[#0F5E59]" />
              <h3 className="text-sm font-semibold text-slate-900">
                Evaluación metodológica
              </h3>
            </div>

            <div className="flex items-start gap-2 rounded-md border border-amber-200 border-l-2 border-l-amber-600 bg-amber-50/40 p-3 text-xs leading-relaxed text-amber-950">
              <ShieldAlert className="mt-0.5 size-4 shrink-0 text-amber-700" />
              <p>
                La evaluación formal (<strong>RoB 2</strong>,{' '}
                <strong>ROBINS-I</strong>, <strong>AMSTAR 2</strong> o{' '}
                <strong>GRADE</strong>) requiere revisión completa y lectura
                estructurada del texto íntegro. Esta ficha muestra la estructura
                preparada y <strong>no genera puntuaciones automáticas ni simuladas</strong>.
              </p>
            </div>

            <div className="flex flex-col gap-2.5">
              {frameworks.map((slot) => (
                <FrameworkCard key={slot.framework} slot={slot} />
              ))}
            </div>
          </section>

          {/* Texto fuente consultado (opcional) */}
          {(study.hasAbstract || fullTextSections.length > 0) && (
            <>
              <Separator />
              <Collapsible open={rawTextOpen} onOpenChange={setRawTextOpen}>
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
                    Ver texto fuente consultado (
                    {fullTextSections.length > 0
                      ? `${fullTextSections.length} secciones de texto completo`
                      : 'Abstract'}
                    )
                  </span>
                  {rawTextOpen ? (
                    <ChevronUp className="size-3.5" />
                  ) : (
                    <ChevronDown className="size-3.5" />
                  )}
                </CollapsibleTrigger>

                <CollapsibleContent className="mt-2.5 flex flex-col gap-3 rounded-lg border border-slate-200 bg-slate-50/60 p-3.5 text-xs leading-relaxed text-slate-700">
                  {study.abstract && (
                    <div>
                      <p className="mb-1 font-semibold uppercase tracking-wide text-slate-900">
                        Abstract
                      </p>
                      <p className="whitespace-pre-line">{study.abstract}</p>
                    </div>
                  )}

                  {fullTextSections.length > 0 && (
                    <div className="flex flex-col gap-2 border-t border-slate-200 pt-2.5">
                      <p className="font-semibold uppercase tracking-wide text-emerald-900">
                        Secciones de texto completo Open Access (
                        {activeProvenance?.source === 'ncbi_pmc'
                          ? 'NCBI PMC'
                          : 'Europe PMC'}
                        )
                      </p>
                      {fullTextSections.map((sec, idx) => (
                        <div key={idx}>
                          <h5 className="font-semibold text-slate-900">
                            {sec.heading}
                          </h5>
                          <p className="mt-0.5 whitespace-pre-line text-slate-700">
                            {sec.text}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </CollapsibleContent>
              </Collapsible>
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
