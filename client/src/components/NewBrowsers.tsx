import { useState } from 'react';
import type { SiteBrowser } from '../../../shared/siteLink';
import { formatRelative } from '../format';
import { siteOpenApi } from './siteLinkApi';

/** In the inbox on this computer: browsers that opened it from the site for the first time. */
export function NewBrowsers({
  browsers,
  onChanged,
}: {
  browsers: SiteBrowser[];
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function act(run: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      await run();
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="inbox-section" aria-label="New browsers">
      <h3>
        A new browser opened this computer <span>{browsers.length}</span>
      </h3>
      <ul>
        {browsers.map((browser) => (
          <li key={browser.id} className="inbox-item">
            <p className="inbox-context">
              <strong>{browser.label}</strong>, {formatRelative(browser.createdAt)}, from your
              account on the site. Was that you?
            </p>
            <footer className="inbox-foot">
              <button
                type="button"
                className="btn btn-sm"
                disabled={busy}
                onClick={() => void act(() => siteOpenApi.known(browser.id))}
              >
                That was me
              </button>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                disabled={busy}
                onClick={() => void act(() => siteOpenApi.signOut(browser.id))}
              >
                Sign it out
              </button>
            </footer>
          </li>
        ))}
      </ul>
      {error && (
        <p className="inbox-context is-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
