import { useState } from 'react';
import type { DidStep, TurnSteps } from '../../../shared/team';
import { ChevronRightIcon, SparklesIcon, WrenchIcon } from '../components/icons';
import { elapsedWords } from './words';
import { teamApi } from './teamApi';

const LONG_THOUGHT_CHARS = 420;
const LONG_THOUGHT_LINES = 6;

function ThoughtBody({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  const long = text.length > LONG_THOUGHT_CHARS || text.split('\n').length > LONG_THOUGHT_LINES;
  return (
    <div className="did-step-body">
      <p className={`did-thought${long && !expanded ? ' is-clamped' : ''}`}>{text}</p>
      {long && (
        <button
          type="button"
          className="did-more"
          aria-expanded={expanded}
          onClick={() => setExpanded((was) => !was)}
        >
          {expanded ? 'Show less' : 'Show more'}
        </button>
      )}
    </div>
  );
}

/** What a bot thought and did for an answer: its reasoning notes, commands, files and tools in order. */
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
  const thinkingCount = did.thinking ?? 0;
  const actionCount = Math.max(0, did.count - thinkingCount);
  const onlyThinking = thinkingCount > 0 && actionCount === 0;
  const duration = elapsedWords(did.durationMs);
  const summaryMeta = [
    thinkingCount > 0 ? (thinkingCount === 1 ? '1 thought' : `${thinkingCount} thoughts`) : '',
    actionCount > 0 ? (actionCount === 1 ? '1 action' : `${actionCount} actions`) : '',
    duration,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <details className="changes did" onToggle={(e) => e.currentTarget.open && load()}>
      <summary>
        <ChevronRightIcon size={14} className="changes-chevron" />
        {onlyThinking && <SparklesIcon size={14} className="did-kind-icon" />}
        {onlyThinking ? 'Thought' : did.count === 1 ? '1 step' : `${did.count} steps`}
        {did.failed > 0 && <span className="did-failed">{did.failed} failed</span>}
        {duration && <span className="did-duration">{duration}</span>}
      </summary>
      {error ? (
        <p role="alert">{error}</p>
      ) : steps ? (
        <>
          {(thinkingCount > 0 || duration) && <p className="did-meta">{summaryMeta}</p>}
          <div className="did-viewport" tabIndex={steps.length > 6 ? 0 : undefined}>
            <ol>
              {steps.map((step, i) =>
                step.kind === 'thinking' ? (
                  <li key={i} className="did-step is-thinking">
                    <SparklesIcon size={14} className="did-step-icon" />
                    <ThoughtBody text={step.label} />
                  </li>
                ) : (
                  <li key={i} className={`did-step is-tool${step.failed ? ' is-failed' : ''}`}>
                    <WrenchIcon size={14} className="did-step-icon" />
                    <div className="did-step-body">
                      <div className="did-step-head">
                        <span className="change-path">{step.label}</span>
                        {step.failed && <small className="did-failed">Failed</small>}
                      </div>
                      {step.error && <pre>{step.error}</pre>}
                    </div>
                  </li>
                ),
              )}
            </ol>
          </div>
        </>
      ) : (
        <p className="muted">Loading…</p>
      )}
    </details>
  );
}
