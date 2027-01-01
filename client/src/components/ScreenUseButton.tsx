import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import type { ScreenUse } from '../../../shared/screenUse';
import type { TeamAgent } from '../../../shared/team';
import { isRemoteClient } from '../remote';
import { RobotIcon } from './icons';
import { screenUseApi } from './screenUseApi';

/** Starts Screen Use in one press: the robot is on the screen and listens. In a bot's chat it is for that bot, in the
 *  menu for the one chosen last. Not shown where it cannot work. */
export function ScreenUseButton({
  bot,
  onError,
}: {
  bot?: Pick<TeamAgent, 'id' | 'name' | 'rules'>;
  onError?: (message: string) => void;
}) {
  const [now, setNow] = useState<ScreenUse | null>(null);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const here = !isRemoteClient();
  const load = useCallback(() => void screenUseApi.status().then(setNow, () => undefined), []);

  useEffect(() => {
    if (!here) return;
    load();
    // The robot can be turned off on the screen, and another bot chosen in Settings.
    window.addEventListener('focus', load);
    window.addEventListener(CHANGED, load);
    return () => {
      window.removeEventListener('focus', load);
      window.removeEventListener(CHANGED, load);
    };
  }, [here, load]);

  const chosen = now?.bots?.find((b) => b.id === (bot?.id ?? now.bot));
  // A bot that only reads may not use the screen.
  if (!here || !now?.available || !chosen || bot?.rules?.work === 'read') return null;
  const on = now.on && now.bot === chosen.id && chosen.apps;

  const failed = (why: string) => (onError ? onError(why) : void navigate('/settings?tab=agents'));
  const start = async () => {
    setBusy(true);
    try {
      const next = await screenUseApi.change({ bot: chosen.id, on: true, use: true, listen: true });
      setNow(next);
      window.dispatchEvent(new Event(CHANGED));
      if (next.problem) failed(next.problem);
    } catch (e) {
      failed((e as Error).message);
    }
    setBusy(false);
  };
  const keys = now.shortcut === 'none' || now.taken ? '' : now.shortcut.split('+').join(' + ');
  const title = on
    ? `Talk to ${chosen.name} from any app${keys && ` (${keys})`}`
    : `Let ${chosen.name} use anything on your screen, and tell it what to do`;
  return (
    <button
      type="button"
      className={bot ? `icon-round screen-use-start${on ? ' is-on' : ''}` : undefined}
      aria-label={`Screen Use with ${chosen.name}`}
      title={title}
      disabled={busy}
      onClick={() => void start()}
    >
      <RobotIcon size={bot ? 20 : 24} strokeWidth={bot ? 1.3 : 1.15} />
      {!bot && (
        <span>
          Screen Use
          {on && keys && <small>{keys}</small>}
        </span>
      )}
    </button>
  );
}
const CHANGED = 'pb-screen-use';
