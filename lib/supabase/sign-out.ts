export interface ClientSignOutRouter {
  replace: (href: string) => void;
  refresh: () => void;
}

export interface SignOutAuthClient {
  auth: {
    signOut: () => Promise<{ error: unknown }>;
  };
}

export interface PerformClientSignOutOptions {
  supabase: SignOutAuthClient;
  router: ClientSignOutRouter;
  onCleared: () => void;
}

export interface PerformClientSignOutResult {
  ok: boolean;
  errorMessage?: string;
}

export const SIGN_OUT_GENERIC_ERROR =
  'No se pudo cerrar la sesión en este momento. Inténtalo de nuevo.';

/**
 * Ejecuta el cierre de sesión en Supabase Auth y solo limpia el estado clínico
 * del cliente y fuerza la revalidación en servidor cuando `signOut()` tiene éxito.
 */
export async function performClientSignOut(
  options: PerformClientSignOutOptions
): Promise<PerformClientSignOutResult> {
  try {
    const { error } = await options.supabase.auth.signOut();
    if (error) {
      return {
        ok: false,
        errorMessage: SIGN_OUT_GENERIC_ERROR,
      };
    }

    options.onCleared();
    options.router.replace('/');
    options.router.refresh();
    return { ok: true };
  } catch {
    return {
      ok: false,
      errorMessage: SIGN_OUT_GENERIC_ERROR,
    };
  }
}
