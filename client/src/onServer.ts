// A ProjectBot on a server looks like the one at home. The link to it (server/servers.ts) says its name once, and
// each has an address of its own here, so the name stays with it.
const KEY = 'pb-server';
const given = new URLSearchParams(location.search).get('server')?.trim().slice(0, 30);
if (given) {
  try {
    localStorage.setItem(KEY, given);
  } catch {
    // Without storage it is known for this page only.
  }
  const url = new URL(location.href);
  url.searchParams.delete('server');
  history.replaceState(history.state, '', url);
}
/** The name of the server this page shows. Null: ProjectBot on this computer. */
export const SERVER_NAME: string | null = (() => {
  if (given) return given;
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
})();
