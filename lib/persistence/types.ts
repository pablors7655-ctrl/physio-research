import type { SynthesisResponsePayload } from '@/lib/synthesis/schema';
import type { FullTextSection, SearchResponsePayload } from '@/lib/types';

export interface SavedSessionSummary {
  id: string;
  title: string;
  originalQuestion: string;
  studiesCount: number;
  claimsCount: number;
  hasSynthesis: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SavedSessionDetail {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  searchResult: SearchResponsePayload;
  synthesis: SynthesisResponsePayload | null;
  fullTextByStudyId: Record<string, FullTextSection[]>;
}
