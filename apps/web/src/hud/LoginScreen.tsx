// Écran de connexion : identifiant + mot de passe du bureau.
import { useState, type FormEvent } from 'react';
import { login } from '../net/auth';

export function LoginScreen({ configured, onDone }: { configured: boolean; onDone: () => void }) {
  const [user, setUser] = useState('admin');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !password) return;
    setBusy(true);
    setError(null);
    const r = await login(user.trim(), password);
    setBusy(false);
    if (r.ok) {
      setPassword('');
      onDone();
    } else {
      setError(r.error ?? 'Connexion impossible.');
    }
  };

  return (
    <div className="login">
      <form className="login-card" onSubmit={submit}>
        <div className="loading-title">HERMES <b>OFFICE</b> <i>2.5D</i></div>
        {!configured ? (
          <div className="status-card warn">
            <b>Aucun compte n’est configuré</b>
            <small>Sur la machine, lance <code>pnpm set-password</code> depuis le dossier du projet, puis recharge la page.</small>
          </div>
        ) : (
          <>
            <label className="field">
              <span>Identifiant</span>
              <input className="text" autoComplete="username" value={user} onChange={(e) => setUser(e.target.value)} />
            </label>
            <label className="field">
              <span>Mot de passe</span>
              <input className="text" type="password" autoComplete="current-password" autoFocus
                value={password} onChange={(e) => setPassword(e.target.value)} />
            </label>
            {error && <p className="login-error">{error}</p>}
            <button className="pill gold login-btn" type="submit" disabled={busy || !password}>
              {busy ? 'Connexion…' : 'Se connecter'}
            </button>
          </>
        )}
      </form>
    </div>
  );
}
