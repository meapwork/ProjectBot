import { useState } from 'react';
import type { DidStep, TurnSteps } from '../../../shared/team';
import { ChevronRightIcon } from '../components/icons';
import { teamApi } from './teamApi';

/** What a bot did for an answer: its commands, files and tools in order, and what went wrong. */
export function Did({ did }: { did: TurnSteps | undefined }) {
  const [steps, setSteps] = useState<DidStep[] | null>(null);
  const [error, setError] = useState('');
  if (!did) return null;
  const load = () => {
    // More can have come since: a message can take several turns.
    if (steps?.length === did.count) return;
    teamApi.steps(did.id).then(
      (all) => {
        setSteps(all);
        setError('');
      },
      (e: Error) => setError(e.message),
    );
  };
  return (
    <details className="changes did" onToggle={(e) => e.currentTarget.open && load()}>
      <summary>
        <ChevronRightIcon size={14} className="changes-chevron" />
        {did.count === 1 ? '1 step' : `${did.count} steps`}
        {did.failed > 0 && <span className="did-failed">{did.failed} failed</span>}
      </summary>
      {error ? (
        <p role="alert">{error}</p>
      ) : steps ? (
        <ol>
          {steps.map((step, i) => (
            <li key={i}>
              <span className="change-path">{step.label}</span>
              {step.failed && <small className="did-failed">Failed</small>}
              {step.error && <pre>{step.error}</pre>}
            </li>
          ))}
        </ol>
      ) : (
        <p className="muted">Loading…</p>
      )}
    </details>
  );
}
