import { useEffect, useState } from 'react';
import type { ModelTarget } from '../../../shared/team';
import { ModelMenu } from '../team/ModelMenu';
import { teamApi } from '../team/teamApi';
import '../team/team.css';

/** Settings: the model that new bots start with. */
export function NewBotsModel({ onError }: { onError: (message: string) => void }) {
  const [target, setTarget] = useState<ModelTarget | null>(null);
  useEffect(() => {
    let here = true;
    teamApi.newBotModel().then(
      (t) => here && setTarget(t),
      (e: Error) => here && onError(e.message),
    );
    return () => {
      here = false;
    };
  }, [onError]);
  // Nothing is installed yet: the list below says so.
  if (!target) return null;
  return (
    <section className="panel new-bots-model" aria-label="Default model">
      <div className="tool-setting">
        <span className="tool-words">
          <b>Default model</b>
          <span className="muted">New bots start with it. Bots you have keep theirs.</span>
        </span>
        <ModelMenu
          name="new bots"
          target={target}
          onChoose={async (next) => {
            try {
              setTarget(await teamApi.setNewBotModel(next));
            } catch (e) {
              onError((e as Error).message);
            }
          }}
        />
      </div>
    </section>
  );
}
