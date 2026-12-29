/* Asks every service of the list (shared/toolCatalog.ts) what it says in public: node --import tsx
   scripts/check-services.ts. Nothing is signed in to or registered, so "ok" is no proof that it lets ProjectBot in. */
import { toolsOf, WantsSignIn } from '../server/toolServers/check.js';
import { type Challenge, discover } from '../server/toolServers/oauth.js';
import { KNOWN_SERVICES, type KnownService } from '../shared/toolCatalog.js';

async function ask({ url, how, scopes }: KnownService): Promise<[boolean, string]> {
  let challenge: Challenge | null = null;
  try {
    const tools = await toolsOf({ url, key: null }, 25_000);
    if (how === 'open') return [true, `open, ${tools.length} tools`];
    // Google shows its tools to everybody and asks only when one is used.
  } catch (e) {
    if (!(e instanceof WantsSignIn)) return [false, (e as Error).message];
    if (how === 'open') return [false, 'asks for a sign-in'];
    challenge = e.challenge;
  }
  if (how === 'key') return [!!challenge, 'asks for a key or a sign-in'];
  const at = await discover(url, challenge);
  const offered = at.scope?.split(' ') ?? [];
  const missing = scopes?.filter((s) => !offered.includes(s)) ?? [];
  if (missing.length) return [false, `does not know ${missing.join(' ')}`];
  // One that registers nobody may read about ProjectBot at its page instead (ElevenLabs, Tableau).
  const way = at.register ? '' : at.takesAddress ? ', by the page about ProjectBot' : ', by hand';
  return [how === 'client' || !!at.register || at.takesAddress, `sign-in at ${at.issuer}${way}`];
}
/** A service that is slow for a moment is asked once more: with 245 of them one or two always are. */
const quiet = (said: string) => /did not answer|Nothing answers/.test(said);
const twice = async (s: KnownService): Promise<readonly [boolean, string]> => {
  const once = () => ask(s).catch((e: Error) => [false, e.message] as const);
  const first = await once();
  if (first[0] || !quiet(first[1])) return first;
  await new Promise((done) => setTimeout(done, 5000));
  return once();
};

const lines: [boolean, string][] = [];
const waiting = [...KNOWN_SERVICES];
await Promise.all(
  Array.from({ length: 8 }, async () => {
    for (let s = waiting.shift(); s; s = waiting.shift()) {
      const [fine, said] = await twice(s);
      lines.push([fine, `${s.label}: ${said}`]);
    }
  }),
);
for (const [fine, line] of lines) console.log(fine ? 'ok ' : 'BAD', line);
process.exit(lines.every(([fine]) => fine) ? 0 : 1);
