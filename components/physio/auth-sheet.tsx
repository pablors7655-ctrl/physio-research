'use client';

import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { createSupabaseBrowserClient } from '@/lib/supabase/client';
import { AlertTriangle, CheckCircle2, Loader2, LogIn, Mail } from 'lucide-react';

interface AuthSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  supabaseConfigured: boolean;
  closedBetaEnabled?: boolean;
  onAuthenticated: () => void;
}

export function AuthSheet({
  open,
  onOpenChange,
  supabaseConfigured,
  closedBetaEnabled = true,
  onAuthenticated,
}: AuthSheetProps) {
  const [mode, setMode] = useState<'signin' | 'signup' | 'magic'>('signin');
  const effectiveMode =
    closedBetaEnabled && mode === 'signup' ? 'signin' : mode;
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!supabaseConfigured) return;

    setLoading(true);
    setError(null);
    setNotice(null);

    try {
      if (effectiveMode === 'magic') {
        if (closedBetaEnabled) {
          const res = await fetch('/api/auth/magic-link', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: email.trim() }),
          });
          const data = (await res.json()) as {
            message?: string;
            error?: string;
          };
          if (!res.ok) {
            setError(
              data.error ?? 'No se pudo solicitar el enlace de acceso.'
            );
            return;
          }
          setNotice(
            data.message ??
              'Si tu cuenta está autorizada, recibirás un enlace de acceso en tu correo electrónico.'
          );
          return;
        }

        const supabase = createSupabaseBrowserClient();
        const { error: otpError } = await supabase.auth.signInWithOtp({
          email: email.trim(),
          options: {
            emailRedirectTo: `${window.location.origin}/auth/callback`,
            shouldCreateUser: false,
          },
        });
        if (otpError) {
          setError(otpError.message);
          return;
        }
        setNotice(
          'Hemos enviado un enlace de acceso a tu correo electrónico.'
        );
        return;
      }

      if (effectiveMode === 'signup') {
        if (closedBetaEnabled) {
          setError(
            'El registro público está desactivado durante la beta cerrada.'
          );
          return;
        }
        const supabase = createSupabaseBrowserClient();
        const { data, error: signUpError } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            emailRedirectTo: `${window.location.origin}/auth/callback`,
          },
        });
        if (signUpError) {
          setError(signUpError.message);
          return;
        }
        if (data.session) {
          onAuthenticated();
          onOpenChange(false);
        } else {
          setNotice(
            'Cuenta creada. Revisa tu correo para confirmar la dirección antes de iniciar sesión.'
          );
        }
        return;
      }

      const supabase = createSupabaseBrowserClient();
      const { error: signInError } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });

      if (signInError) {
        setError(signInError.message);
        return;
      }

      onAuthenticated();
      onOpenChange(false);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'No se pudo completar la autenticación.'
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full sm:max-w-md">
        <SheetHeader className="pb-2">
          <SheetTitle className="flex items-center gap-2 text-base">
            <LogIn className="size-4 text-teal-700" />
            Acceso clínico (Supabase Auth)
          </SheetTitle>
          <SheetDescription className="text-xs">
            Inicia sesión para guardar consultas clínicas, estrategias MeSH y
            síntesis trazables en tu historial privado.
          </SheetDescription>
        </SheetHeader>

        <div className="mt-4 flex flex-col gap-4 px-4">
          {!supabaseConfigured ? (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs leading-relaxed text-amber-950">
              <p className="font-semibold">
                Supabase aún no está configurado en este entorno
              </p>
              <p className="mt-1.5">
                Para activar el inicio de sesión y el historial persistente:
              </p>
              <ol className="mt-2 list-decimal space-y-1 pl-4">
                <li>
                  Ejecuta la migración{' '}
                  <code className="rounded bg-amber-100 px-1 py-0.5 font-mono text-[11px]">
                    supabase/migrations/0001_phase4_schema.sql
                  </code>{' '}
                  en el SQL Editor de tu proyecto Supabase.
                </li>
                <li>
                  Añade{' '}
                  <code className="rounded bg-amber-100 px-1 py-0.5 font-mono text-[11px]">
                    NEXT_PUBLIC_SUPABASE_URL
                  </code>{' '}
                  y{' '}
                  <code className="rounded bg-amber-100 px-1 py-0.5 font-mono text-[11px]">
                    NEXT_PUBLIC_SUPABASE_ANON_KEY
                  </code>{' '}
                  en tu archivo <code className="font-mono">.env.local</code>.
                </li>
              </ol>
            </div>
          ) : (
            <>
              <div
                className={`grid gap-1 rounded-lg bg-slate-100 p-1 text-xs ${
                  closedBetaEnabled ? 'grid-cols-2' : 'grid-cols-3'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    setMode('signin');
                    setError(null);
                    setNotice(null);
                  }}
                  className={`rounded-md py-1.5 font-medium transition-colors ${
                    effectiveMode === 'signin'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Entrar
                </button>
                {!closedBetaEnabled && (
                  <button
                    type="button"
                    onClick={() => {
                      setMode('signup');
                      setError(null);
                      setNotice(null);
                    }}
                    className={`rounded-md py-1.5 font-medium transition-colors ${
                      effectiveMode === 'signup'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Crear cuenta
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setMode('magic');
                    setError(null);
                    setNotice(null);
                  }}
                  className={`rounded-md py-1.5 font-medium transition-colors ${
                    effectiveMode === 'magic'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Enlace email
                </button>
              </div>

              <form onSubmit={handleSubmit} className="flex flex-col gap-3">
                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="auth-email"
                    className="text-xs font-medium text-slate-700"
                  >
                    Correo electrónico
                  </label>
                  <Input
                    id="auth-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="fisio@clinica.com"
                  />
                </div>

                {effectiveMode !== 'magic' && (
                  <div className="flex flex-col gap-1.5">
                    <label
                      htmlFor="auth-password"
                      className="text-xs font-medium text-slate-700"
                    >
                      Contraseña
                    </label>
                    <Input
                      id="auth-password"
                      type="password"
                      required
                      minLength={6}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Mínimo 6 caracteres"
                    />
                  </div>
                )}

                {error && (
                  <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-900">
                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                    <span>{error}</span>
                  </div>
                )}

                {notice && (
                  <div className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 text-xs text-emerald-900">
                    <CheckCircle2 className="mt-0.5 size-3.5 shrink-0" />
                    <span>{notice}</span>
                  </div>
                )}

                <Button
                  type="submit"
                  disabled={loading}
                  className="bg-teal-700 text-white hover:bg-teal-800"
                >
                  {loading ? (
                    <>
                      <Loader2 className="size-4 animate-spin" />
                      Procesando...
                    </>
                  ) : effectiveMode === 'magic' ? (
                    <>
                      <Mail className="size-4" />
                      Enviar enlace de acceso
                    </>
                  ) : effectiveMode === 'signup' ? (
                    'Registrar cuenta'
                  ) : (
                    'Iniciar sesión'
                  )}
                </Button>
              </form>
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
