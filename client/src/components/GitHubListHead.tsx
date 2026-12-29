import type { ReactNode } from 'react';
import { listToTop } from '../stuckTop';
import { RefreshIcon } from './icons';

/** What chooses a list on the GitHub tab, in one row that stays while the list scrolls. */
export function GitHubListHead({
  title,
  switcher,
  state,
  onState,
  busy,
  onRefresh,
}: {
  title: 'Issues' | 'Pull requests';
  /** Issues or Pull requests. It stands where the title would. */
  switcher?: ReactNode;
  state: 'open' | 'closed';
  onState: (state: 'open' | 'closed') => void;
  busy: boolean;
  onRefresh: () => void;
}) {
  const what = title.toLowerCase();
  return (
    <div className="panel-header gh-head">
      <h2 className={switcher ? 'sr-only' : undefined}>{title}</h2>
      {switcher}
      <div className="actions">
        <div className="segmented" role="group" aria-label={`Show ${what}`}>
          {(['open', 'closed'] as const).map((s) => (
            <button
              key={s}
              type="button"
              className={state === s ? 'is-active' : undefined}
              aria-pressed={state === s}
              onClick={(e) => {
                if (s === state) return;
                listToTop(e.currentTarget, '.github-panel');
                onState(s);
              }}
            >
              {s === 'open' ? 'Open' : 'Closed'}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="icon-round"
          disabled={busy}
          aria-label={busy ? 'Loading…' : `Refresh ${what}`}
          title={busy ? 'Loading…' : `Refresh ${what}`}
          onClick={onRefresh}
        >
          {busy ? <span className="spinner" /> : <RefreshIcon size={18} />}
        </button>
      </div>
    </div>
  );
}
