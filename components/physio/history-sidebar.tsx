'use client';

import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import type { SavedSessionSummary } from '@/lib/persistence/types';
import {
  AlertTriangle,
  Clock,
  History,
  Loader2,
  LogIn,
  Sparkles,
  Trash2,
} from 'lucide-react';

interface HistorySidebarProps {
  supabaseConfigured: boolean;
  userEmail: string | null;
  sessions: SavedSessionSummary[];
  loading: boolean;
  error?: string | null;
  activeSessionId: string | null;
  loadingSessionId: string | null;
  onSelectSession: (sessionId: string) => void;
  onDeleteSession: (sessionId: string) => void;
  onOpenAuth: () => void;
}

function formatShortDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('es-ES', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function HistorySidebar({
  supabaseConfigured,
  userEmail,
  sessions,
  loading,
  error = null,
  activeSessionId,
  loadingSessionId,
  onSelectSession,
  onDeleteSession,
  onOpenAuth,
}: HistorySidebarProps) {
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  return (
    <Card className="gap-3 rounded-lg border border-slate-200 bg-white py-4 ring-0">
      <CardHeader className="px-4 pb-0">
        <CardTitle className="flex items-center justify-between gap-2 text-sm font-semibold text-slate-900">
          <span className="flex items-center gap-2">
            <History className="size-4 text-[#0F5E59]" />
            Historial clínico
          </span>
          {userEmail && (
            <Badge
              variant="secondary"
              className="rounded bg-slate-100 text-slate-700 text-[10px] tabular-nums"
            >
              {sessions.length}
            </Badge>
          )}
        </CardTitle>
      </CardHeader>

      <CardContent className="flex flex-col gap-3 px-4 text-xs">
        {!supabaseConfigured ? (
          <div className="rounded-md border border-dashed border-slate-300 bg-slate-50/60 p-3 text-[11px] leading-relaxed text-slate-600">
            <p className="font-medium text-slate-800">
              Persistencia preparada (Supabase)
            </p>
            <p className="mt-1">
              Configura Supabase en <code className="font-mono">.env.local</code>{' '}
              para activar el historial privado de consultas y síntesis.
            </p>
          </div>
        ) : !userEmail ? (
          <div className="flex flex-col gap-2.5 rounded-md border border-slate-200 bg-slate-50/60 p-3">
            <p className="text-[11px] leading-relaxed text-slate-600">
              Inicia sesión para guardar búsquedas clínicas, estrategias MeSH y
              síntesis trazables en tu historial.
            </p>
            <Button
              type="button"
              size="sm"
              onClick={onOpenAuth}
              className="bg-[#0F5E59] text-white hover:bg-[#0B4A46] text-xs"
            >
              <LogIn className="size-3.5" />
              Iniciar sesión
            </Button>
          </div>
        ) : loading ? (
          <div className="flex items-center gap-2 py-4 text-slate-500">
            <Loader2 className="size-4 animate-spin text-[#0F5E59]" />
            <span>Cargando historial...</span>
          </div>
        ) : error ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-[11px] text-red-900"
          >
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-red-600" />
            <span>{error}</span>
          </div>
        ) : sessions.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/60 p-3 text-[11px] text-slate-500">
            Aún no has guardado ninguna consulta clínica. Ejecuta una búsqueda y
            pulsa &ldquo;Guardar consulta&rdquo;.
          </div>
        ) : (
          <div className="flex max-h-[65vh] flex-col gap-2 overflow-y-auto pr-0.5">
            {sessions.map((session) => {
              const isActive = activeSessionId === session.id;
              const isOpening = loadingSessionId === session.id;
              const isConfirmingDelete = confirmDeleteId === session.id;

              return (
                <div
                  key={session.id}
                  className={`group rounded-md border p-2.5 transition-colors ${
                    isActive
                      ? 'border-slate-200 border-l-2 border-l-[#0F5E59] bg-slate-50'
                      : 'border-slate-200/80 bg-white hover:border-slate-300 hover:bg-slate-50/60'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      disabled={isOpening}
                      aria-busy={isOpening}
                      onClick={() => {
                        setConfirmDeleteId(null);
                        onSelectSession(session.id);
                      }}
                      className="min-w-0 flex-1 text-left"
                    >
                      <p className="line-clamp-2 flex items-center gap-1.5 font-medium leading-snug text-slate-900 group-hover:text-[#0F5E59]">
                        {isOpening && (
                          <Loader2 className="size-3 shrink-0 animate-spin text-[#0F5E59]" />
                        )}
                        <span className="line-clamp-2">{session.title}</span>
                      </p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px] text-slate-500">
                        <span className="inline-flex items-center gap-1">
                          <Clock className="size-2.5" />
                          {formatShortDate(session.updatedAt)}
                        </span>
                        <span className="tabular-nums">
                          · {session.studiesCount} est.
                        </span>
                        {session.hasSynthesis && (
                          <Badge
                            variant="outline"
                            className="h-4 rounded border-[#0F5E59]/25 bg-[#0F5E59]/5 px-1.5 text-[9px] text-[#0F5E59]"
                          >
                            <Sparkles className="size-2.5" />
                            Síntesis
                          </Badge>
                        )}
                      </div>
                    </button>

                    {isConfirmingDelete ? (
                      <div className="flex shrink-0 items-center gap-1">
                        <Button
                          type="button"
                          variant="destructive"
                          size="xs"
                          onClick={() => {
                            setConfirmDeleteId(null);
                            onDeleteSession(session.id);
                          }}
                          className="h-6 px-2 text-[10px]"
                        >
                          Borrar
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          onClick={() => setConfirmDeleteId(null)}
                          className="h-6 px-1.5 text-[10px] text-slate-600"
                        >
                          No
                        </Button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={isOpening}
                        title="Eliminar consulta guardada"
                        aria-label={`Eliminar consulta guardada: ${session.title}`}
                        onClick={() => setConfirmDeleteId(session.id)}
                        className="rounded p-1 text-slate-400 transition-colors hover:bg-red-50 hover:text-red-600 disabled:opacity-40"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
