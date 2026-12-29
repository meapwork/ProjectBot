import { Component, type ReactNode } from 'react';

const RELOADED = 'pb-reloaded-at';

/** Code of a page that is no longer there: the app was updated while this tab stayed open. */
export const isOldCode = (error: Error): boolean =>
  /dynamically imported module|importing a module script failed|unable to preload css/i.test(
    `${error.name} ${error.message}`,
  );

/** Loads the page again, once a minute at most, and only when the app answers. */
async function loadAgainOnce(): Promise<void> {
  try {
    if (Date.now() - Number(sessionStorage.getItem(RELOADED)) < 60_000) return;
    if (!(await fetch('/', { cache: 'no-store' })).ok) return;
    sessionStorage.setItem(RELOADED, String(Date.now()));
    location.reload();
  } catch {
    // It does not answer, or nothing can be remembered: the button is there.
  }
}

interface Props {
  /** What is shown here. Another value is a new start. */
  at?: string | number | null;
  /** A whole page: old code loads the page again by itself, as nothing typed is lost here. */
  page?: boolean;
  className?: string;
  /** Another way out, such as back to the list on a phone. */
  back?: { label: string; onClick: () => void };
  children: ReactNode;
}
interface State {
  error: Error | null;
  at: Props['at'];
}

/** What fails while it is drawn takes only its own part of the screen with it. */
export class Safe extends Component<Props, State> {
  override state: State = { error: null, at: this.props.at };

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }
  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return props.at === state.at ? null : { at: props.at, error: null };
  }
  override componentDidCatch(error: unknown) {
    if (this.props.page && error instanceof Error && isOldCode(error)) void loadAgainOnce();
  }

  override render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const old = isOldCode(error);
    const { back, className = '' } = this.props;
    return (
      <section className={`${className} empty safe`} role="alert">
        <h2>{old ? 'Load the page again' : 'This part could not be shown'}</h2>
        <p>
          {old
            ? 'ProjectBot was updated or restarted while this page was open.'
            : 'The rest still works, and your bots keep working.'}
        </p>
        <div className="safe-ways">
          {!old && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => this.setState({ error: null })}
            >
              Try again
            </button>
          )}
          <button
            type="button"
            className={`btn${old ? ' btn-primary' : ''}`}
            onClick={() => location.reload()}
          >
            Load the page again
          </button>
          {back && (
            <button type="button" className="btn" onClick={back.onClick}>
              {back.label}
            </button>
          )}
        </div>
        <details>
          <summary>What went wrong</summary>
          <code>{error.message}</code>
        </details>
      </section>
    );
  }
}
