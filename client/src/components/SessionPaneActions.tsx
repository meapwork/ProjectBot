import { useState, type MutableRefObject } from 'react';
import type { AgentSession } from '../../../shared/types';
import { api } from '../api';
import { ConfirmDelete } from './ConfirmDelete';
import { RefreshIcon, RobotIcon } from './icons';
import { MakeBot } from './MakeBot';
import { SessionContinue } from './SessionContinue';
import { SessionImageButton } from './SessionImageButton';
import { SessionProgress } from './SessionProgress';

// A session terminal's own actions, the same wherever its pane is shown: the global Agents
// workspace (grid and docked list) and a project's Agents tab. One component, so the two headers
// cannot drift apart again (the project's lacked Continue and "→ Review").
//
//   → Review   the linked card, once the work looks done
//   progress   what the CLI reports it is doing
//   continue   type "continue" into a CLI that stopped to wait
//   restart / stop / start, and dispose for an ended one-time task session
//   image      attach a picture to the terminal (the chat view has its own), last beside fullscreen
//
// The caller wraps it (its own layout and the ⋯ overflow on phones).

/** Those whose conversation in a terminal goes on in a chat (server/team/service.ts). */
const MAKES_BOT = ['claude', 'codex'];

export function SessionPaneActions({
  session: s,
  view,
  pasteRef,
  showProgress = true,
  showContinue = true,
  onChanged,
  onDeleted,
  onError,
}: {
  session: AgentSession;
  /** The pane's current view: in the chat, the composer has the image and continue actions. */
  view: 'chat' | 'terminal';
  pasteRef: MutableRefObject<((text: string) => void) | null>;
  /** False where the list row already shows the progress. */
  showProgress?: boolean;
  /** False while the list shows ended sessions only. */
  showContinue?: boolean;
  onChanged: (session: AgentSession) => void;
  /** Given where an ended task session may be disposed from the pane. */
  onDeleted?: (id: number) => void;
  onError: (message: string) => void;
}) {
  const running = s.status === 'running';
  const [restarting, setRestarting] = useState(false);
  const [making, setMaking] = useState(false);
  const [cardNote, setCardNote] = useState<string | null>(null);
  const restartBusy = restarting || (!!s.restartProgress && s.restartProgress !== 'failed');

  const act = async (fn: () => Promise<AgentSession>) => {
    try {
      onChanged(await fn());
    } catch (e) {
      onError((e as Error).message);
    }
  };

  /** Hand the linked card on to Review once the work in this session looks done. */
  const sendCardToReview = async () => {
    if (!s.cardId) return;
    try {
      await api.updateCard(s.cardId, { status: 'review' });
      setCardNote(`${s.cardKey} → Review`);
      setTimeout(() => setCardNote(null), 2500);
    } catch (e) {
      onError((e as Error).message);
    }
  };

  return (
    <>
      <span className="session-secondary-actions">
        {cardNote && (
          <span className="badge badge-live" role="status">
            {cardNote}
          </span>
        )}
        {s.cardId && !cardNote && (
          <button
            type="button"
            className="icon-btn icon-btn-text"
            title={`Move ${s.cardKey} to Review`}
            onClick={() => void sendCardToReview()}
          >
            → Review
          </button>
        )}
        {showProgress && s.terminal === 'pty' && (
          <SessionProgress session={s} onChanged={onChanged} />
        )}
      </span>
      <span className="session-primary-actions">
        {s.terminal === 'pty' &&
          !s.orchestratorId &&
          !s.isBot &&
          MAKES_BOT.includes(s.providerId) && (
            <button
              type="button"
              className="icon-btn"
              aria-label={`Make ${s.name} a bot`}
              title="Make it a bot: go on with this conversation in the chat"
              onClick={() => setMaking(true)}
            >
              <RobotIcon size={14} />
            </button>
          )}
        {making && <MakeBot session={s} onClose={() => setMaking(false)} />}
        {showContinue &&
          (view !== 'chat' ? (
            <SessionContinue session={s} onError={onError} iconOnly />
          ) : (
            // Chat view: the composer has a Continue key on wide screens; phones get this copy in
            // the ⋯ menu, left of Restart, instead of one in the crowded header (PM-584).
            <span className="session-continue-menu">
              <SessionContinue session={s} onError={onError} iconOnly />
            </span>
          ))}
        {running ? (
          <>
            <button
              type="button"
              className="icon-btn"
              aria-label={`Restart ${s.name}`}
              title="Restart session (stop, then start)"
              disabled={restartBusy}
              onClick={async () => {
                setRestarting(true);
                try {
                  await act(() => api.restartSession(s.id));
                } finally {
                  setRestarting(false);
                }
              }}
            >
              {restarting ? (
                <span className="spinner" aria-hidden="true" />
              ) : (
                <RefreshIcon size={14} />
              )}
            </button>
            <button
              type="button"
              className="icon-btn"
              aria-label="Stop session"
              title="Stop session"
              disabled={restarting}
              onClick={() => void act(() => api.stopSession(s.id))}
            >
              ■
            </button>
          </>
        ) : (
          <button
            type="button"
            className="icon-btn"
            aria-label="Start session"
            title="Start session"
            onClick={() => void act(() => api.startSession(s.id))}
          >
            ▶
          </button>
        )}
        {running && s.terminal === 'pty' && view !== 'chat' && (
          <SessionImageButton sessionId={s.id} pasteRef={pasteRef} onError={onError} />
        )}
        {!running && s.cardId && !s.supervise && onDeleted && (
          <ConfirmDelete
            small
            label={`Dispose ${s.name}`}
            heading={`Dispose task session ${s.name}?`}
            message="This removes the ended session and its recorded output. The linked task stays on the board."
            confirmLabel="Dispose session"
            onConfirm={() => onDeleted(s.id)}
          />
        )}
      </span>
    </>
  );
}
