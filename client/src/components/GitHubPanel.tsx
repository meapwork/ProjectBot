import { useCallback, useState } from 'react';
import { listToTop, useStuckTop } from '../stuckTop';
import { IssuesPanel } from './IssuesPanel';
import { PullRequestsPanel } from './PullRequestsPanel';

type View = 'pulls' | 'issues';

/** The project's GitHub tab (PM-1112): pull requests and issues, one switch apart. */
export function GitHubPanel({ projectId, visible }: { projectId: number; visible: boolean }) {
  const [view, setView] = useState<View>('issues');
  const [counts, setCounts] = useState<Record<View, number | null>>({ issues: null, pulls: null });
  const setIssues = useCallback((n: number) => setCounts((c) => ({ ...c, issues: n })), []);
  const setPulls = useCallback((n: number) => setCounts((c) => ({ ...c, pulls: n })), []);
  const stuckTop = useStuckTop();
  const switcher = (
    <div className="segmented" role="group" aria-label="GitHub view">
      {(
        [
          ['issues', 'Issues'],
          ['pulls', 'Pull requests'],
        ] as const
      ).map(([id, label]) => (
        <button
          key={id}
          type="button"
          className={view === id ? 'is-active' : undefined}
          aria-pressed={view === id}
          onClick={(e) => {
            listToTop(e.currentTarget, '.github-panel');
            setView(id);
          }}
        >
          {label}
          {!!counts[id] && (
            <span className="badge" style={{ marginLeft: 6 }} aria-label={`${counts[id]} open`}>
              {counts[id] >= 100 ? '100+' : counts[id]}
            </span>
          )}
        </button>
      ))}
    </div>
  );
  const shared = { projectId, visible, switcher };
  return (
    <div className="github-panel" ref={stuckTop}>
      <div hidden={view !== 'pulls'}>
        <PullRequestsPanel {...shared} onOpenCount={setPulls} />
      </div>
      <div hidden={view !== 'issues'}>
        <IssuesPanel {...shared} onOpenCount={setIssues} />
      </div>
    </div>
  );
}
