'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  formatSessionAsClinicalText,
  formatSessionAsMarkdown,
} from '@/lib/persistence/export';
import type { SynthesisResponsePayload } from '@/lib/synthesis/schema';
import type { SearchResponsePayload } from '@/lib/types';
import { Check, Copy, Download, FileCode2, FileText } from 'lucide-react';

interface ExportSessionBarProps {
  searchResult: SearchResponsePayload;
  synthesis: SynthesisResponsePayload | null;
}

function downloadFile(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function ExportSessionBar({
  searchResult,
  synthesis,
}: ExportSessionBarProps) {
  const [copiedMode, setCopiedMode] = useState<'text' | 'md' | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);

  const exportData = {
    searchResult,
    synthesis,
  };

  const handleCopy = async (mode: 'text' | 'md') => {
    const content =
      mode === 'md'
        ? formatSessionAsMarkdown(exportData)
        : formatSessionAsClinicalText(exportData);
    try {
      setCopyError(null);
      await navigator.clipboard.writeText(content);
      setCopiedMode(mode);
      setTimeout(() => setCopiedMode(null), 2000);
    } catch {
      setCopyError('No se pudo copiar al portapapeles; usa la descarga (.md / .txt).');
    }
  };

  const slug = searchResult.strategy.originalQuestion
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);

  const baseName = `physioresearch-${slug || 'consulta'}`;

  return (
    <div
      aria-label="Opciones de exportación documental"
      className="flex flex-wrap items-center gap-1.5"
    >
      <Button
        type="button"
        variant="outline"
        size="xs"
        onClick={() => void handleCopy('text')}
        className="text-xs"
      >
        {copiedMode === 'text' ? (
          <Check className="size-3 text-emerald-700" />
        ) : (
          <Copy className="size-3" />
        )}
        {copiedMode === 'text' ? 'Copiado (texto)' : 'Copiar nota clínica'}
      </Button>

      <Button
        type="button"
        variant="outline"
        size="xs"
        onClick={() => void handleCopy('md')}
        className="text-xs"
      >
        {copiedMode === 'md' ? (
          <Check className="size-3 text-emerald-700" />
        ) : (
          <FileCode2 className="size-3" />
        )}
        {copiedMode === 'md' ? 'Copiado (MD)' : 'Copiar Markdown'}
      </Button>

      <Button
        type="button"
        variant="ghost"
        size="xs"
        aria-label="Descargar sesión en formato Markdown"
        onClick={() =>
          downloadFile(
            formatSessionAsMarkdown(exportData),
            `${baseName}.md`,
            'text/markdown;charset=utf-8'
          )
        }
        className="text-xs text-slate-600"
      >
        <Download className="size-3" />
        .md
      </Button>

      <Button
        type="button"
        variant="ghost"
        size="xs"
        aria-label="Descargar sesión en texto plano"
        onClick={() =>
          downloadFile(
            formatSessionAsClinicalText(exportData),
            `${baseName}.txt`,
            'text/plain;charset=utf-8'
          )
        }
        className="text-xs text-slate-600"
      >
        <FileText className="size-3" />
        .txt
      </Button>

      {copyError && (
        <span role="status" className="text-[11px] text-amber-800">
          {copyError}
        </span>
      )}
    </div>
  );
}
