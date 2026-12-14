// Checklist « Premiers pas » : de l'ouverture du bureau à la première conversation, en moins de 5 minutes.
import { useOffice } from '../state/store';
import { live } from '../state/live';

export function Onboarding() {
  const done = useOffice((s) => s.settings.onboardingDone);
  const c = useOffice((s) => s.connection);
  const agents = useOffice((s) => s.agents);
  const chats = useOffice((s) => s.chats);
  const povTried = useOffice((s) => s.settings.povTried);
  const update = useOffice((s) => s.updateSettings);
  if (done) return null;

  const real = agents.filter((a) => a.kind === 'hermes');
  const talked = real.some((a) => chats[a.id]?.messages.some((m) => m.role === 'assistant' && m.done));
  const steps = [
    { ok: c.status === 'online', label: 'Bridge connecté', hint: 'Lance « pnpm start » dans le dossier du projet.' },
    { ok: c.mode === 'live', label: `Hermes connecté${c.hermesVersion ? ` (${c.hermesVersion})` : ''}`, hint: 'Le gateway Hermes doit tourner avec l’API server activée.' },
    {
      ok: real.length > 1, label: 'Recruter un premier agent', hint: 'Choisis un rôle : il devient un vrai profil Hermes.',
      action: () => useOffice.getState().openPanel('recruit'), actionLabel: 'Recruter',
    },
    {
      ok: talked, label: 'Discuter avec un agent', hint: 'Écris-lui, ou maintiens 🎤 pour lui parler.',
      action: () => {
        const s = useOffice.getState();
        const id = real[real.length - 1]?.id ?? 'default';
        s.select([id]); live.focusRequest = { agentId: id, at: Date.now() }; s.openPanel('chat', id);
      },
      actionLabel: 'Discuter',
    },
    {
      ok: povTried, label: 'Entrer dans le bureau (vue POV)', hint: 'Touche C, puis Z Q S D pour marcher.',
      action: () => { useOffice.getState().setView('pov'); update({ povTried: true }); }, actionLabel: 'Essayer',
    },
  ];
  const count = steps.filter((s) => s.ok).length;

  return (
    <div className="onboarding" onPointerDown={(e) => e.stopPropagation()}>
      <div className="onb-head">
        <b>Premiers pas</b>
        <span className="onb-count">{count}/{steps.length}</span>
        <button className="onb-close" title="Masquer" onClick={() => update({ onboardingDone: true })}>×</button>
      </div>
      {steps.map((s) => (
        <div key={s.label} className={`onb-step ${s.ok ? 'ok' : ''}`}>
          <span className="onb-check">{s.ok ? '✓' : ''}</span>
          <span className="onb-text"><span>{s.label}</span>{!s.ok && <small>{s.hint}</small>}</span>
          {!s.ok && s.action && <button className="pill gold" onClick={s.action}>{s.actionLabel}</button>}
        </div>
      ))}
      {count === steps.length && <button className="pill gold onb-done" onClick={() => update({ onboardingDone: true })}>C’est parti !</button>}
    </div>
  );
}
