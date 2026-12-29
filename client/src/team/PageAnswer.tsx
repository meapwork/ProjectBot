import { useState } from 'react';
import { teamApi } from './teamApi';

/** Yes or no to what a bot wants to do in its browser. */
export function PageAnswer({
  threadId,
  question,
  act,
}: {
  threadId: number;
  question: string;
  act: (action: () => Promise<unknown>) => Promise<void>;
}) {
  const [sent, setSent] = useState(false);
  const answer = (yes: boolean) => {
    setSent(true);
    void act(() => teamApi.browserAllow(threadId, question, yes)).finally(() => setSent(false));
  };
  return (
    <>
      <button
        type="button"
        className="btn btn-primary"
        disabled={sent}
        onClick={() => answer(true)}
      >
        Allow
      </button>
      <button type="button" className="btn" disabled={sent} onClick={() => answer(false)}>
        Do not allow
      </button>
    </>
  );
}
