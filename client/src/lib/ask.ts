/** Every question to ProjectBot goes through here, so that one place knows when it has stopped. */
export const NO_ANSWER = 'ProjectBot does not answer';
export const isNoAnswer = (error: unknown): boolean =>
  error instanceof Error && error.message === NO_ANSWER;

const AGAIN_MS = 2000;
let down = false;
let looking = false;
const listeners = new Set<() => void>();
const back = new Set<() => void>();

function say(next: boolean) {
  if (down === next) return;
  down = next;
  if (!next) for (const go of [...back]) go();
  for (const tell of listeners) tell();
}

/** One lost request is no proof: a page that is left ends its requests too. */
async function look(): Promise<void> {
  if (looking) return;
  looking = true;
  for (;;) {
    // A sign-in page in front of it (Cloudflare Access) is an answer too.
    const up = await fetch('/api/health', { cache: 'no-store', redirect: 'manual' }).then(
      () => true,
      () => false,
    );
    say(!up);
    if (up) break;
    await new Promise((again) => setTimeout(again, AGAIN_MS));
  }
  looking = false;
}

/** `fetch`, with plain words in place of the browser's when nothing answers. */
export async function ask(url: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (e) {
    // Stopped by the page itself.
    if (!(e instanceof TypeError)) throw e;
    void look();
    throw new Error(NO_ANSWER, { cause: e });
  }
}

export const serverDown = {
  subscribe(tell: () => void) {
    listeners.add(tell);
    return () => void listeners.delete(tell);
  },
  get: () => down,
};

/** Calls when it answers again after it had stopped. Returns how to end that. */
export function onBack(go: () => void): () => void {
  back.add(go);
  return () => void back.delete(go);
}
