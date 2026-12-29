import type { AgentProviderStatus } from '../../../shared/types';
import { ConfirmDelete } from './ConfirmDelete';

/** Whether version `a` is newer than `b`, by its numbers only. */
export function isNewer(a: string, b: string): boolean {
  const numbers = (v: string) => (/^\d+(\.\d+)*/.exec(v)?.[0] ?? '').split('.').map(Number);
  const [x, y] = [numbers(a), numbers(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  }
  return false;
}

/** The install, update and remove buttons of one AI tool in Settings. */
export function ToolInstall({
  tool,
  latest,
  confirming,
  installing,
  onAsk,
  onCancel,
  onInstall,
  onRemove,
}: {
  tool: AgentProviderStatus;
  /** Newest version, once the owner checked. */
  latest: string | null;
  confirming: boolean;
  installing: boolean;
  onAsk: () => void;
  onCancel: () => void;
  onInstall: () => void;
  onRemove: () => Promise<void>;
}) {
  if (installing) return <span className="badge">installing…</span>;
  if (confirming) {
    return (
      <span className="actions">
        <button type="button" className="btn btn-primary btn-sm" onClick={onInstall}>
          Confirm {tool.available ? 'download' : 'install'}
        </button>
        <button type="button" className="btn btn-sm" onClick={onCancel}>
          Cancel
        </button>
      </span>
    );
  }
  const update = tool.version && latest && isNewer(latest, tool.version) ? latest : null;
  return (
    <>
      {tool.available && !update && (
        <span className={`badge badge-done${latest && tool.version ? '' : ' is-usual'}`}>
          {latest && tool.version ? 'up to date' : 'installed'}
        </span>
      )}
      {(!tool.available || update) &&
        (tool.install ? (
          <button
            type="button"
            className="btn btn-sm"
            title={
              update && !tool.managed
                ? "Downloads it into ProjectBot's own folder. This computer's copy stays as it is."
                : undefined
            }
            onClick={onAsk}
          >
            {!tool.available ? 'Install' : tool.managed ? `Update to ${update}` : `Get ${update}`}
          </button>
        ) : (
          <span className="faint" style={{ fontSize: 12.5 }}>
            manual install{' '}
            {tool.installUrl && (
              <a href={tool.installUrl} target="_blank" rel="noreferrer">
                docs
              </a>
            )}
          </span>
        ))}
      {tool.managed && (
        <ConfirmDelete
          small
          label={`Remove ProjectBot's copy of ${tool.name}`}
          heading={`Remove ProjectBot's copy of ${tool.name}?`}
          message="Your logins and conversations stay. ProjectBot then uses this computer's own copy, if there is one."
          confirmLabel="Remove"
          onConfirm={onRemove}
        />
      )}
    </>
  );
}
