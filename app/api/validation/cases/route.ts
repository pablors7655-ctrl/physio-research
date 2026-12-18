import fs from 'node:fs/promises';
import path from 'node:path';
import { requireBetaApiAccess } from '@/lib/beta/auth';
import { isSupabaseConfigured } from '@/lib/supabase/config';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { PHASE5_BENCHMARK_QUESTIONS } from '@/lib/validation/benchmark-questions';
import type { ValidationCaseReport } from '@/lib/validation/evaluator';

async function readValidationReportFile(
  filename:
    | 'phase6_1-validation-report.json'
    | 'phase6-validation-report.json'
    | 'phase5-validation-report.json'
): Promise<ValidationCaseReport[] | null> {
  try {
    const filePath = path.join(process.cwd(), 'validation', filename);
    const raw = await fs.readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw) as
      | ValidationCaseReport[]
      | {
          cases?: ValidationCaseReport[];
          phase6Cases?: ValidationCaseReport[];
          phase61Cases?: ValidationCaseReport[];
        };

    const cases = Array.isArray(parsed)
      ? parsed
      : (parsed.phase61Cases ?? parsed.phase6Cases ?? parsed.cases ?? []);

    return Array.isArray(cases) && cases.length > 0 ? cases : null;
  } catch {
    return null;
  }
}

async function loadLatestValidationCases(): Promise<{
  benchmarkVersion: string;
  sourceFile: string | null;
  cases: ValidationCaseReport[];
}> {
  const phase61Cases = await readValidationReportFile(
    'phase6_1-validation-report.json'
  );
  if (phase61Cases) {
    return {
      benchmarkVersion: 'phase6_1',
      sourceFile: 'phase6_1-validation-report.json',
      cases: phase61Cases,
    };
  }

  const phase6Cases = await readValidationReportFile('phase6-validation-report.json');
  if (phase6Cases) {
    return {
      benchmarkVersion: 'phase6',
      sourceFile: 'phase6-validation-report.json',
      cases: phase6Cases,
    };
  }

  const phase5Cases = await readValidationReportFile('phase5-validation-report.json');
  if (phase5Cases) {
    return {
      benchmarkVersion: 'phase5',
      sourceFile: 'phase5-validation-report.json',
      cases: phase5Cases,
    };
  }

  return {
    benchmarkVersion: 'phase6',
    sourceFile: null,
    cases: PHASE5_BENCHMARK_QUESTIONS.map((q) => ({
      questionId: q.id,
      area: q.area,
      originalQuestion: q.question,
      searchStrategy: {
        meshTerms: [],
        pubmedQuery: '',
        europePmcQuery: '',
      },
      sourcesConsulted: [],
      deduplication: {
        rawTotal: 0,
        deduplicatedTotal: 0,
        duplicatesRemoved: 0,
        matchedByDoi: 0,
        matchedByPmid: 0,
      },
      retrievedStudiesSummary: [],
      selectedStudiesForSynthesis: [],
      synthesisResponse: null,
      claimReferences: [],
      detectedLimitations: [
        'Aún no se ha ejecutado el benchmark empírico sobre esta pregunta.',
      ],
      automatedChecks: {
        disclaimer:
          'Controles estructurales automáticos: NO constituyen validación clínica definitiva.',
        sourcesSucceeded: [],
        sourcesFailed: [],
        totalStudiesRetrieved: 0,
        studiesWithAbstract: 0,
        studiesWithPmidOrDoiPct: 0,
        top5LexicalRelevancePct: 0,
        top10HighHierarchyCount: 0,
        top10LowHierarchyCount: 0,
        designDistributionTop10: {},
        synthesisSucceeded: false,
        studiesSelectedForSynthesisCount: 0,
        claimsCount: 0,
        allClaimsLinkedToExistingStudies: false,
        unverifiedClaimStudyIds: [],
        zeroGuardrailFabrications: true,
        hasAllFourClinicalBlocks: false,
        uncertaintyRecognizedInAllClaims: false,
        scopeAccuratelyMarkedAbstractOnly: true,
      },
      humanClinicalReview: [],
    })),
  };
}

export async function GET() {
  const betaGuard = await requireBetaApiAccess({ requireValidationAccess: true });
  if (!betaGuard.ok) return betaGuard.response;

  if (!isSupabaseConfigured()) {
    return Response.json(
      {
        error:
          'Supabase no está configurado. La validación clínica humana requiere autenticación y persistencia.',
        code: 'SUPABASE_NOT_CONFIGURED',
      },
      { status: 503 }
    );
  }

  let user: { id: string; email?: string | null } | null = null;
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.auth.getUser();
    if (!error && data.user) {
      user = data.user;
    }
  } catch {
    user = null;
  }

  if (!user) {
    return Response.json(
      { error: 'Debes iniciar sesión para acceder a los casos de validación clínica.' },
      { status: 401 }
    );
  }

  const loaded = await loadLatestValidationCases();
  return Response.json(loaded);
}
