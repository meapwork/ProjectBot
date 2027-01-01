import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { LiveProgress, LiveStep } from '../../../shared/team';
import { CheckIcon, ChevronRightIcon, SparklesIcon, WrenchIcon } from '../components/icons';
import { TeamAvatar } from './AgentAvatar';
import { PhoneSheet } from './PhoneSheet';
import { usePhone } from './usePhone';
import { elapsedWords } from './words';

const LIVE_STEPS_OPEN_KEY = 'pb.team.liveStepsOpen';

/**
 * Plain-text inline preview of a model thinking step. Picks the newest non-empty paragraph so the
 * owner sees what the bot is considering now, strips markdown marks, and caps length on a word.
 */
export function thinkingPreview(text: string | undefined, maxChars = 240): string {
  if (!text) return '';
  const paragraphs = text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
  const latest = paragraphs.at(-1) ?? '';
  if (!latest) return '';
  const plain = latest
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/^[-*+]\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/_([^_\n]+)_/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  if (!plain) return '';
  if (plain.length <= maxChars) return plain;
  const slice = plain.slice(0, maxChars);
  const boundary = slice.lastIndexOf(' ');
  const cut = boundary > maxChars * 0.6 ? slice.slice(0, boundary) : slice;
  return `${cut.trimEnd()}…`;
}

function readOpenPref(): boolean {
  try {
    return localStorage.getItem(LIVE_STEPS_OPEN_KEY) === 'true';
  } catch {
    return false;
  }
}

function writeOpenPref(open: boolean): void {
  try {
    localStorage.setItem(LIVE_STEPS_OPEN_KEY, String(open));
  } catch {
    // Ignore storage errors in private windows.
  }
}

function FailedError({ error }: { error: string }) {
  const [shown, setShown] = useState(false);
  return (
    <>
      <button
        type="button"
        className="team-step-error-toggle"
        aria-expanded={shown}
        onClick={() => setShown((was) => !was)}
      >
        <ChevronRightIcon size={12} className="changes-chevron" />
        {shown ? 'Hide error' : 'Show error'}
      </button>
      {shown && <pre className="team-step-error">{error}</pre>}
    </>
  );
}

function StepRow({ step, rowKey }: { step: LiveStep; rowKey: string }) {
  const active = step.status === 'started';
  if (step.kind === 'thinking') {
    return (
      <li key={rowKey} className={`team-step is-thinking${active ? ' is-active' : ''}`}>
        <SparklesIcon size={13} className="team-step-icon" />
        <div className="team-step-body">
          <div className="team-step-head">
            <span className="team-step-action">{active ? 'Thinking' : 'Thought'}</span>
          </div>
          {step.detail && <p className="team-step-thought">{step.detail}</p>}
        </div>
      </li>
    );
  }
  return (
    <li key={rowKey} className={`team-step is-tool is-${step.status}${active ? ' is-active' : ''}`}>
      <WrenchIcon size={13} className="team-step-icon" />
      <div className="team-step-body">
        <div className="team-step-head">
          <span className="team-step-action">{step.action}</span>
          {step.status !== 'completed' && (
            <span className={`team-step-state is-${step.status}`}>
              {step.status === 'failed' ? 'Failed' : 'Running'}
            </span>
          )}
        </div>
        {step.detail && <code className="team-step-detail">{step.detail}</code>}
        {step.error && <FailedError error={step.error} />}
      </div>
    </li>
  );
}

export function TaskList({
  tasks,
  who,
}: {
  tasks: NonNullable<LiveProgress['tasks']>;
  who?: string;
}) {
  const [expanded, setExpanded] = useState(true);
  if (!tasks.length) return null;
  return (
    <section className="turn-tasks">
      <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        <ChevronRightIcon size={16} className="changes-chevron" />
        <strong>{who ? `${who} · Tasks` : 'Tasks'}</strong>
        <span>
          {tasks.filter((t) => t.state === 'done').length}/{tasks.length}
        </span>
      </button>
      {expanded && (
        <ol>
          {tasks.map((task, i) => (
            <li key={i} className={`is-${task.state}`}>
              <span className="turn-task-mark" aria-hidden="true">
                {task.state === 'done' && <CheckIcon size={14} />}
              </span>
              <span>
                <span className="sr-only">
                  {task.state === 'done'
                    ? 'Completed'
                    : task.state === 'active'
                      ? 'In progress'
                      : 'Pending'}
                  .{' '}
                </span>
                {task.text}
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/** Live progress and expandable chronological tool steps shown while a bot works. */
export function LiveSteps({
  progress,
  overrideAction,
  who,
  agentId,
  onToggle,
}: {
  progress: LiveProgress;
  /** Optional summary text replacing the latest step's action (e.g. Screen Use app). */
  overrideAction?: string;
  /** Bot name shown in the summary when displayed inside a channel. */
  who?: string;
  agentId?: number;
  onToggle?: () => void;
}) {
  const latest = progress.recent.at(-1);
  const [open, setOpen] = useState(readOpenPref);
  const phone = usePhone();
  const [sheet, setSheet] = useState(false);
  if (!phone && sheet) setSheet(false);
  const startedMs = progress.startedAt ? Date.parse(progress.startedAt) : NaN;
  const [now, setNow] = useState(() => Date.now());
  const viewport = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  useEffect(() => {
    if (!Number.isFinite(startedMs)) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [startedMs]);

  const latestKey = `${progress.count}:${latest?.status ?? ''}:${latest?.detail?.length ?? 0}:${progress.updates?.at(-1)?.text ?? ''}`;
  useLayoutEffect(() => {
    const el = viewport.current;
    if ((phone ? sheet : open) && el && stick.current) el.scrollTop = el.scrollHeight;
  }, [open, latestKey, phone, sheet]);

  if (!latest) return null;

  const elapsed = elapsedWords(now - startedMs);
  const latestIsThinking = latest.kind === 'thinking';
  const preview = latestIsThinking && !overrideAction ? thinkingPreview(latest.detail) : '';
  const startIndex = Math.max(1, progress.count - progress.recent.length + 1);
  const follow = () => {
    const el = viewport.current;
    if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
  };
  const updatesAfter = (after: number) =>
    progress.updates?.map(
      (update, index) =>
        update.after === after && (
          <li key={index} className="team-step is-update">
            <span aria-hidden="true" className="team-step-icon" />
            <span>{update.text}</span>
          </li>
        ),
    );
  const timeline = (
    <ol aria-label="Recent steps" start={startIndex}>
      {updatesAfter(startIndex - 1)}
      {progress.recent.map((step, index) => {
        const rowKey = `${startIndex + index}-${step.id ?? ''}`;
        return (
          <Fragment key={rowKey}>
            <StepRow step={step} rowKey={rowKey} />
            {updatesAfter(startIndex + index)}
          </Fragment>
        );
      })}
    </ol>
  );

  if (phone)
    return (
      <>
        <button
          className="phone-progress"
          type="button"
          aria-haspopup="dialog"
          aria-expanded={sheet}
          onClick={() => {
            stick.current = true;
            setSheet(true);
          }}
        >
          {agentId !== undefined && <TeamAvatar id={agentId} size={36} />}
          <span>
            <span>
              {who && <strong>{who} · </strong>}
              {overrideAction ||
                (latest.status === 'failed'
                  ? 'A tool step failed. View details'
                  : preview || latest.action)}
            </span>
            <small>
              {progress.count} {progress.count === 1 ? 'step' : 'steps'}
              {elapsed && <span aria-hidden="true">{` · ${elapsed}`}</span>}
            </small>
          </span>
          <ChevronRightIcon size={18} />
        </button>
        {sheet && (
          <PhoneSheet
            title="Thinking"
            scrollRef={viewport}
            onScroll={follow}
            onClose={() => setSheet(false)}
          >
            <div className="phone-timeline">
              {startIndex > 1 && (
                <p>
                  Showing the last {progress.recent.length} of {progress.count} steps
                </p>
              )}
              {timeline}
            </div>
          </PhoneSheet>
        )}
      </>
    );

  return (
    <details
      className="team-progress"
      open={open}
      onToggle={(e) => {
        const next = e.currentTarget.open;
        setOpen(next);
        writeOpenPref(next);
        onToggle?.();
      }}
    >
      <summary>
        <ChevronRightIcon size={14} className="changes-chevron" />
        {latestIsThinking ? (
          <SparklesIcon size={14} className="team-step-kind is-thinking" />
        ) : (
          <WrenchIcon size={14} className="team-step-kind" />
        )}
        {who && <strong className="team-progress-who">{who}</strong>}
        {preview ? (
          <span className="team-progress-thought">{preview}</span>
        ) : latestIsThinking && !overrideAction ? (
          <span className="team-progress-current">
            {latest.status === 'completed' ? 'Thought' : 'Thinking'}
          </span>
        ) : (
          <>
            <span className="team-progress-current">
              {overrideAction || latest.action}
              {latest.status === 'failed' && ' · Failed'}
            </span>
            {progress.count > 1 && (
              <span className="team-progress-step">{progress.count} steps</span>
            )}
          </>
        )}
        {elapsed && <span className="team-progress-time">{elapsed}</span>}
      </summary>
      {open && (
        <div className="team-steps-viewport" ref={viewport} tabIndex={0} onScroll={follow}>
          {timeline}
        </div>
      )}
    </details>
  );
}
