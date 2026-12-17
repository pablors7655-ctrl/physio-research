import { XMLParser } from 'fast-xml-parser';
import type { FullTextSection } from '@/lib/types';

const EUROPE_PMC_REST = 'https://www.ebi.ac.uk/europepmc/webservices/rest';

const jatsParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  trimValues: true,
  isArray: (name) => ['sec', 'p'].includes(name),
});

function extractText(node: unknown): string {
  if (node === null || node === undefined) return '';
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(extractText).filter(Boolean).join(' ');
  }
  if (typeof node === 'object') {
    const obj = node as Record<string, unknown>;
    const parts: string[] = [];
    if ('#text' in obj) parts.push(extractText(obj['#text']));
    for (const [k, v] of Object.entries(obj)) {
      if (k === '#text' || k.startsWith('@_') || k === 'xref') continue;
      parts.push(extractText(v));
    }
    return parts.filter(Boolean).join(' ');
  }
  return '';
}

function cleanText(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
}

function collectSections(
  secNodes: Array<Record<string, unknown>>,
  out: FullTextSection[]
) {
  for (const sec of secNodes) {
    const heading = cleanText(extractText(sec.title)) || 'Sección';
    const paragraphs = Array.isArray(sec.p)
      ? sec.p.map((p) => cleanText(extractText(p))).filter(Boolean)
      : [];

    if (paragraphs.length > 0) {
      out.push({
        heading,
        text: paragraphs.join('\n\n'),
      });
    }

    if (Array.isArray(sec.sec)) {
      collectSections(sec.sec as Array<Record<string, unknown>>, out);
    }
  }
}

/**
 * Descarga y extrae secciones de texto completo abierto (JATS XML) desde la API
 * oficial de Europe PMC cuando el artículo posee un PMCID Open Access válido.
 */
export async function fetchEuropePmcOpenAccessFullText(
  pmcid: string
): Promise<FullTextSection[]> {
  const cleanPmcid = pmcid.trim().toUpperCase();
  if (!/^PMC\d+$/i.test(cleanPmcid)) {
    throw new Error('PMCID inválido para consulta de texto completo.');
  }

  const url = `${EUROPE_PMC_REST}/${encodeURIComponent(cleanPmcid)}/fullTextXML`;
  const res = await fetch(url, {
    signal: AbortSignal.timeout(18000),
    headers: { Accept: 'application/xml, text/xml' },
    cache: 'no-store',
  });

  if (!res.ok) {
    throw new Error(
      `Europe PMC no devolvió texto completo XML para ${cleanPmcid} (HTTP ${res.status}).`
    );
  }

  const xml = await res.text();
  const parsed = jatsParser.parse(xml) as {
    article?: {
      body?: {
        sec?: Array<Record<string, unknown>>;
      };
    };
  };

  const rootSections = parsed.article?.body?.sec ?? [];
  const sections: FullTextSection[] = [];
  collectSections(rootSections, sections);

  if (sections.length === 0) {
    throw new Error(
      `El XML recuperado para ${cleanPmcid} no contiene secciones textuales analizables.`
    );
  }

  return sections;
}
