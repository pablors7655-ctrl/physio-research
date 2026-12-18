'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { BetaPrivacyNotice } from '@/components/physio/beta-privacy-notice';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { createSupabaseBrowserClient } from '@/lib/supabase/client';
import { performClientSignOut } from '@/lib/supabase/sign-out';
import type { BetaAccessDenialReason } from '@/lib/beta/allowlist';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Lock,
  LogOut,
  Mail,
} from 'lucide-react';

interface ClosedBetaGateProps {
  supabaseConfigured: boolean;
  authenticated: boolean;
  reason?: BetaAccessDenialReason;
  callbackError?: string | null;
}

export function ClosedBetaGate({
  supabaseConfigured,
  authenticated,
  reason,
  callbackError,
}: ClosedBetaGateProps) {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mode, setMode] = useState<'magic' | 'password'>('magic');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(
    callbackError === 'unauthorized'
      ? 'Tu cuenta no está incluida en la lista de acceso de esta beta cerrada.'
      : callbackError === 'auth_failed'
        ? 'El enlace de acceso ha caducado o no es válido. Solicita uno nuevo.'
        : callbackError === 'unavailable'
          ? 'El acceso a PhysioResearch no está disponible en este momento.'
          : null
  );
  const [notice, setNotice] = useState<string | null>(null);

  const handleMagicLink = async (e: FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setNotice(null);

    try {
      const res = await fetch('/api/auth/magic-link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim() }),
      });
      const data = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) {
        setError(data.error ?? 'No se pudo solicitar el enlace de acceso.');
        return;
      }
      setNotice(
        data.message ??
          'Hemos enviado un enlace de acceso a tu correo electrónico.'
      );
    } catch {
      setError('Error de red al solicitar el enlace de acceso.');
    } finally {
      setLoading(false);
    }
  };

  const handlePasswordSignIn = async (e: FormEvent) => {
    e.preventDefault();
    if (!supabaseConfigured) return;
    setLoading(true);
    setError(null);
    setNotice(null);

    try {
      const supabase = createSupabaseBrowserClient();
      const { error: signInErr } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (signInErr) {
        setError(signInErr.message);
        return;
      }
      router.refresh();
    } catch {
      setError('No se pudo iniciar sesión.');
    } finally {
      setLoading(false);
    }
  };

  const handleSignOut = async () => {
    if (!supabaseConfigured) return;
    setError(null);
    const supabase = createSupabaseBrowserClient();
    const signOutResult = await performClientSignOut({
      supabase,
      router,
      onCleared: () => {
        setEmail('');
        setPassword('');
        setError(null);
        setNotice(null);
      },
    });
    if (!signOutResult.ok) {
      setError(
        signOutResult.errorMessage ??
          'No se pudo cerrar la sesión en este momento. Inténtalo de nuevo.'
      );
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#F7F8F9] px-4 py-12">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-xl bg-[#0F5E59] text-white">
            <Activity className="size-5" />
          </div>
          <div>
            <h1 className="text-base font-semibold text-slate-900">
              PhysioResearch — Beta cerrada
            </h1>
            <p className="text-xs text-slate-500">
              Acceso privado por invitación (48 horas)
            </p>
          </div>
        </div>

        <div className="mt-4">
          <BetaPrivacyNotice compact />
        </div>

        {reason === 'beta_unavailable' ? (
          <div className="mt-5 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-950">
            <Lock className="mt-0.5 size-4 shrink-0" />
            <span>
              El acceso privado a PhysioResearch no está disponible en este
              momento.
            </span>
          </div>
        ) : !supabaseConfigured ? (
          <div className="mt-5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-950">
            El servicio de autenticación no está disponible en este momento.
          </div>
        ) : authenticated &&
          (reason === 'not_allowlisted' || reason === 'unconfirmed_email') ? (
          <div className="mt-5 space-y-4">
            <div className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-3.5 text-xs text-red-900">
              <Lock className="mt-0.5 size-4 shrink-0" />
              <span>
                {reason === 'unconfirmed_email'
                  ? 'Debes confirmar tu correo electrónico antes de acceder a la beta cerrada.'
                  : 'Has iniciado sesión, pero esta cuenta no está autorizada en la lista de participantes de la beta cerrada.'}
              </span>
            </div>
            {error && (
              <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-900">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}
            <Button
              type="button"
              variant="outline"
              onClick={() => void handleSignOut()}
              className="w-full"
            >
              <LogOut className="size-4" />
              Cerrar sesión e intentar con otra cuenta
            </Button>
          </div>
        ) : (
          <div className="mt-5 space-y-4">
            <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1 text-xs">
              <button
                type="button"
                onClick={() => {
                  setMode('magic');
                  setError(null);
                  setNotice(null);
                }}
                className={`rounded-md py-1.5 font-medium transition-colors ${
                  mode === 'magic'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Enlace mágico
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('password');
                  setError(null);
                  setNotice(null);
                }}
                className={`rounded-md py-1.5 font-medium transition-colors ${
                  mode === 'password'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Contraseña
              </button>
            </div>

            <form
              onSubmit={
                mode === 'magic' ? handleMagicLink : handlePasswordSignIn
              }
              className="space-y-3"
            >
              <div className="space-y-1.5">
                <label
                  htmlFor="beta-email"
                  className="text-xs font-medium text-slate-700"
                >
                  Correo autorizado
                </label>
                <Input
                  id="beta-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="fisio@clinica.com"
                />
              </div>

              {mode === 'password' && (
                <div className="space-y-1.5">
                  <label
                    htmlFor="beta-password"
                    className="text-xs font-medium text-slate-700"
                  >
                    Contraseña
                  </label>
                  <Input
                    id="beta-password"
                    type="password"
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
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
                className="w-full bg-[#0F5E59] text-white hover:bg-[#0B4A46]"
              >
                {loading ? (
                  <>
                    <Loader2 className="size-4 animate-spin" />
                    Verificando...
                  </>
                ) : mode === 'magic' ? (
                  <>
                    <Mail className="size-4" />
                    Enviar enlace de acceso
                  </>
                ) : (
                  'Entrar en la beta'
                )}
              </Button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
