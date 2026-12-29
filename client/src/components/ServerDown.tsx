import { useSyncExternalStore } from 'react';
import { NO_ANSWER, serverDown } from '../lib/ask';

/** Said once for the whole page. It goes when the app is back. */
export function ServerDown() {
  const down = useSyncExternalStore(serverDown.subscribe, serverDown.get);
  return (
    <div role="status">
      {down && (
        <p className="server-down">
          <span className="spinner" aria-hidden="true" />
          <span>
            <strong>{NO_ANSWER}.</strong> Is it still running? This page goes on by itself when it
            is back.
          </span>
        </p>
      )}
    </div>
  );
}
