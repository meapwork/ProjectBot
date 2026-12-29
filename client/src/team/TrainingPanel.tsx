import { useEffect, useState } from 'react';
import { TRAINING_HELP, type TrainingLogin } from '../../../shared/aiTraining';
import { teamApi } from './teamApi';

/** Google's data goes only to an AI login of which the owner said here that it does not train on it. */
export function TrainingPanel() {
  const [logins, setLogins] = useState<TrainingLogin[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    teamApi.aiTraining().then(setLogins, (e: Error) => setError(e.message));
  }, []);
  const tick = async (login: TrainingLogin) => {
    setError('');
    try {
      setLogins(await teamApi.setAiTraining({ ...pick(login), off: !login.off }));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <section className="ai-training" aria-label="Google apps and AI training">
      <h2>Google apps and AI training</h2>
      <p className="muted">
        Your mail and files shouldn’t end up training an AI, and Google asks us to make sure of it.
        ProjectBot can’t see that setting, so turn training off with your AI provider first, then
        tick the login here. A bot can use your Google apps once every login it might run on is
        ticked, and Fast control if you turned it on. Subagents need all of them.
      </p>
      {error && (
        <div className="error-banner" role="alert">
          {error}
        </div>
      )}
      {logins?.length === 0 && <p className="muted">No AI login is signed in yet.</p>}
      <ul>
        {logins?.map((l) => {
          const help = TRAINING_HELP[l.providerId];
          return (
            <li key={`${l.providerId}#${l.accountId}`}>
              <label>
                <input type="checkbox" checked={l.off} onChange={() => void tick(l)} />
                <span>
                  Training is off for {l.tool}, {l.email ?? l.label}
                </span>
              </label>
              {help && (
                <span className="muted">
                  {help.how}{' '}
                  <a href={help.url} target="_blank" rel="noreferrer">
                    Open the page
                  </a>
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const pick = ({ providerId, accountId }: TrainingLogin) => ({ providerId, accountId });
