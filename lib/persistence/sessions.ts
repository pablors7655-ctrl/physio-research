import { z } from 'zod';
import type { SavedSessionDetail, SavedSessionSummary } from '@/lib/persistence/types';
import type {
  StudyCitationRef,
  SynthesisResponsePayload,
  TraceableClaim,
} from '@/lib/synthesis/schema';
import type {
  ClinicalSearchStrategy,
  FullTextSection,
  NormalizedStudy,
  SearchAudit,
} from '@/lib/types';

export const SaveSessionPayloadSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  searchResult: z.object({
    strategy: z.object({
      originalQuestion: z.string().min(1),
    }).passthrough(),
    audit: z.object({
      executedAt: z.string(),
    }).passthrough(),
    studies: z.array(
      z.object({
        id: z.string().min(1),
      }).passthrough()
    ),
  }),
  synthesis: z
    .object({
      clinical_synthesis: z.object({
        what_we_know: z.string(),
        what_we_do_not_know: z.string(),
        contradictory_results: z.string(),
        statistical_vs_clinical_relevance: z.string(),
      }),
      claims: z.array(
        z.object({
          claim_id: z.string(),
          claim_text: z.string(),
          supporting_study_ids: z.array(z.string()),
          contradicting_study_ids: z.array(z.string()),
          evidence_relationship: z.enum([
            'direct_support',
            'partial_support',
            'contradictory',
          ]),
          source_location: z.enum([
            'abstract',
            'full_text',
            'abstract_and_full_text',
          ]),
          confidence_or_uncertainty: z.string(),
          explanation: z.string(),
        })
      ),
      study_citations: z.array(z.unknown()),
      metadata: z.unknown(),
    })
    .nullable(),
  fullTextByStudyId: z
    .record(
      z.string(),
      z.array(
        z.object({
          heading: z.string(),
          text: z.string(),
        })
      )
    )
    .default({}),
});

export type SaveSessionPayload = z.infer<typeof SaveSessionPayloadSchema>;

export function buildSessionTitle(question: string, customTitle?: string): string {
  if (customTitle && customTitle.trim()) return customTitle.trim().slice(0, 140);
  const trimmed = question.trim();
  return trimmed.length > 100 ? `${trimmed.slice(0, 97)}...` : trimmed;
}

export interface RawSessionRow {
  id: string;
  title: string;
  original_question: string;
  search_strategy: ClinicalSearchStrategy;
  sources_consulted: SearchAudit;
  clinical_synthesis: SynthesisResponsePayload['clinical_synthesis'] | null;
  synthesis_metadata: {
    study_citations?: StudyCitationRef[];
    metadata?: SynthesisResponsePayload['metadata'];
  } | null;
  created_at: string;
  updated_at: string;
}

export interface RawSessionStudyRow {
  study_key: string;
  citation_number: number | null;
  study_data: NormalizedStudy;
  full_text_sections: FullTextSection[] | null;
  sort_order: number;
}

export interface RawSessionClaimRow {
  claim_id: string;
  claim_text: string;
  supporting_study_ids: string[];
  contradicting_study_ids: string[];
  evidence_relationship: TraceableClaim['evidence_relationship'];
  source_location: TraceableClaim['source_location'];
  confidence_or_uncertainty: string;
  explanation: string;
  sort_order: number;
}

export function mapSessionSummary(
  row: RawSessionRow & {
    studiesCount: number;
    claimsCount: number;
  }
): SavedSessionSummary {
  return {
    id: row.id,
    title: row.title,
    originalQuestion: row.original_question,
    studiesCount: row.studiesCount,
    claimsCount: row.claimsCount,
    hasSynthesis: row.clinical_synthesis !== null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function rehydrateSessionDetail(
  session: RawSessionRow,
  studyRows: RawSessionStudyRow[],
  claimRows: RawSessionClaimRow[]
): SavedSessionDetail {
  const sortedStudies = [...studyRows].sort(
    (a, b) => a.sort_order - b.sort_order
  );
  const sortedClaims = [...claimRows].sort(
    (a, b) => a.sort_order - b.sort_order
  );

  const studies: NormalizedStudy[] = sortedStudies.map((r) => r.study_data);
  const fullTextByStudyId: Record<string, FullTextSection[]> = {};

  for (const r of sortedStudies) {
    if (r.full_text_sections && r.full_text_sections.length > 0) {
      fullTextByStudyId[r.study_key] = r.full_text_sections;
    }
  }

  const synthesis: SynthesisResponsePayload | null =
    session.clinical_synthesis && session.synthesis_metadata?.metadata
      ? {
          clinical_synthesis: session.clinical_synthesis,
          claims: sortedClaims.map((c) => ({
            claim_id: c.claim_id,
            claim_text: c.claim_text,
            supporting_study_ids: c.supporting_study_ids,
            contradicting_study_ids: c.contradicting_study_ids,
            evidence_relationship: c.evidence_relationship,
            source_location: c.source_location,
            confidence_or_uncertainty: c.confidence_or_uncertainty,
            explanation: c.explanation,
          })),
          study_citations: session.synthesis_metadata.study_citations ?? [],
          metadata: session.synthesis_metadata.metadata,
        }
      : null;

  return {
    id: session.id,
    title: session.title,
    createdAt: session.created_at,
    updatedAt: session.updated_at,
    searchResult: {
      strategy: session.search_strategy,
      audit: session.sources_consulted,
      studies,
    },
    synthesis,
    fullTextByStudyId,
  };
}
