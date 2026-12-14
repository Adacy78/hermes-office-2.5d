// Connexion au Bridge : identifiant + mot de passe, puis cookie de session (géré par le navigateur).

/** Événement déclenché quand la session n'est plus valide : l'interface repasse à l'écran de connexion. */
export const SESSION_LOST = 'ho-session-lost';

export interface AuthStatus {
  configured: boolean;
  authenticated: boolean;
}

export async function authStatus(): Promise<AuthStatus> {
  const r = await fetch('/bridge/auth/status', { credentials: 'same-origin', cache: 'no-store' });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return (await r.json()) as AuthStatus;
}

export async function login(user: string, password: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const r = await fetch('/bridge/auth/login', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user, password }),
    });
    const data = (await r.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    return { ok: r.ok && data.ok === true, error: data.error ?? (r.ok ? undefined : 'Connexion impossible.') };
  } catch {
    return { ok: false, error: 'Le Bridge ne répond pas. Vérifie que le bureau tourne.' };
  }
}

export async function logout(): Promise<void> {
  await fetch('/bridge/auth/logout', { method: 'POST', credentials: 'same-origin' }).catch(() => undefined);
}
