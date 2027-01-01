import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import inspector from 'node:inspector';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { recentRequests, traceRequests } from './activityTrail.js';
import { backPath } from './toolServers/signIns.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getRequestListener } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { createApp } from './app.js';
import { config } from './config.js';
import { installCrashForensics } from './crashForensics.js';
import { serveBroken } from './backup/brokenPage.js';
import { checkDb, isDamage } from './backup/copy.js';
import { DB } from './backup/files.js';
import { putBack } from './backup/restore.js';
import { Backups } from './backup/service.js';
import { openDb, type Db } from './db.js';
import { getSetting, setSetting } from './store.js';
import { ALREADY_RUNNING_MARKER, claimInstance, isAlive, releaseInstance } from './instance.js';
import { LAN_HEADER, REMOTE_HEADER, viaCloudflare } from './fromOutside.js';
import { SITE_HEADER } from './site/open.js';
import { LanBundle, viteBuilder } from './lanBundle.js';
import { handlePreviewUpgrade, previewHostPort, proxyPreviewHost } from './previewHost.js';
import { appendFileSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';

/** scripts/launch.mjs watches for this line to retry on the next port. Keep in sync with it. */
const PORT_IN_USE_MARKER = '[server] EADDRINUSE';
/** The same line as in scripts/serverRecovery.mjs. */
const RESTART_MARKER = '[server] START_AGAIN';

const here = path.dirname(fileURLToPath(import.meta.url));

/** The launcher passes its PID: it owns this instance across dev restarts (tsx watch). */
const launcherPid = Number(process.env.PM_LAUNCHER_PID) || null;

// Observe fatal errors without suppressing Node's normal nonzero exit. The launcher also
// watches this marker because tsx watch may stay alive after its server child crashes.
process.on('uncaughtExceptionMonitor', (error, origin) => {
  const detail = `${new Date().toISOString()} [server] FATAL ${origin}: ${error.stack ?? error}\n`;
  try {
    mkdirSync(config.dataDir, { recursive: true });
    appendFileSync(path.join(config.dataDir, 'server-crashes.log'), detail);
  } catch {
    /* stderr remains available if the data disk cannot be written. */
  }
  process.stderr.write(detail);
});

installCrashForensics(config.dataDir);

async function main() {
  // Must run before the database/supervisor start: a second server would relaunch the same
  // supervised agent sessions as the first.
  const other = await claimInstance(config.dataDir, {
    pid: process.pid,
    owner: launcherPid ?? process.pid,
    url: `http://localhost:${config.port}`,
    startedAt: new Date().toISOString(),
  });
  if (other) {
    console.error(`${ALREADY_RUNNING_MARKER} ${other.url}`);
    console.error(`ProjectBot is already running for this data folder at ${other.url}`);
    process.exit(0);
  }

  const backups = new Backups(config.dataDir);
  const restarts = process.env.PB_STARTS_AGAIN === '1';
  const notBack = await putBack(config.dataDir);
  if (notBack) backups.note(notBack);
  let db: Db;
  try {
    // A bad page in the middle lets a database open, and would end the app at any time later.
    const file = path.join(config.dataDir, DB);
    if (existsSync(file)) await checkDb(file);
    db = openDb(config.dataDir);
  } catch (e) {
    if (!isDamage(e)) throw e;
    console.error('[server] the database is damaged:', (e as Error).message);
    const end = (then: () => void) => {
      releaseInstance(config.dataDir, process.pid);
      then();
    };
    serveBroken({
      dataDir: config.dataDir,
      port: config.port,
      hosts: ['127.0.0.1', '::1'],
      restarts,
      onListening: () =>
        console.log(`[server] waiting for a backup on http://localhost:${config.port}`),
      onError: (error) =>
        end(() => {
          if (error.code === 'EADDRINUSE')
            console.error(`${PORT_IN_USE_MARKER}: port ${config.port} is already in use.`);
          else console.error('Server error:', error);
          process.exit(1);
        }),
      onWanted: () => end(startAgain),
    });
    process.on('SIGINT', () => end(() => process.exit(0)));
    process.on('SIGTERM', () => end(() => process.exit(0)));
    return watchLauncher(() => end(() => process.exit(0)));
  }
  // Accounts belong to the whole computer, and ProjectBot may be switching them already. Two apps
  // rotating one login would fight, so ProjectBot rotates only after the owner turns it on here.
  // Codex is the only CLI where that is on by default.
  if (getSetting(db, 'codex-accounts-auto-switch') === null)
    setSetting(db, 'codex-accounts-auto-switch', false);
  const root = new Hono();
  let handle: (req: IncomingMessage, res: ServerResponse) => void = (_req, res) =>
    res.writeHead(503).end();
  // What the two listeners of ProjectManager's code kept here: hashed devices and a sealed secret for doors that
  // are gone (docs/DECISIONS.md, 19).
  db.exec("DELETE FROM settings WHERE key IN ('lan_access', 'remote_access')");
  const api = createApp(db, {
    dataDir: config.dataDir,
    backup: { backups, restarts, restart: () => shutdown(true) },
    // Sessions live in the session host and survive server restarts (AGENT_HOST=off disables).
    agentHost: process.env.AGENT_HOST !== 'off',
    // Agent processes share Settings → CPU budget (affinity + below-normal priority).
    cpuBudget: true,
  });
  root.route('/', api);
  // A p<port>.localhost host is a previewed dev server on its own origin (any method, live-reload
  // sockets): this computer's loopback listener only.
  const blockedPorts = () => new Set<number>([config.port]);
  const route = (req: IncomingMessage, res: ServerResponse) => {
    // Somebody pointed a tunnel at this port. Its requests look local once the Host is rewritten, so they are
    // refused rather than trusted.
    if (viaCloudflare(req.headers)) {
      res.writeHead(403, { 'content-type': 'text/plain' }).end('Forbidden host');
      return;
    }
    const port = previewHostPort(req.headers.host);
    if (port === null) handle(req, res);
    else proxyPreviewHost(req, res, port, blockedPorts());
  };
  // Boards follow commits on their own: new commits' card refs apply within ~15s, no Refresh.
  api.scanner.watchCommits();
  // Pull requests on GitHub move cards too (open → Review, merged → Done).
  api.scanner.watchPullRequests();
  // Stats stay fresh on their own: the stalest project is rescanned once it is 15+ minutes old.
  api.scanner.refreshPeriodically();
  // Session names follow /rename in the CLIs, and renames here reach the CLIs.
  api.supervisor.syncTitlesPeriodically();
  // ProjectManager's orchestrators are not used here: bots do that job (docs/DECISIONS.md). Their code
  // stays for upstream merges and for what the team shares with it, but none of their timers run.
  api.accounts?.usage.start();
  api.team.start();
  api.routines.start();
  api.telegram.start();
  void api.screenIcon.start();
  api.siteLink.start();
  api.siteOpen.start(`http://127.0.0.1:${config.port}`);
  api.cardLinkWriteBack.start();
  backups.start();

  const server = createServer();
  server.prependListener('upgrade', (req, socket, head) => {
    if (viaCloudflare(req.headers)) return void socket.destroy();
    handlePreviewUpgrade(req, socket, head, blockedPorts());
  });

  if (config.isProduction) {
    // dist/server/index.js -> dist/client
    const clientDir = path.relative(process.cwd(), path.join(here, '..', 'client'));
    // Built assets carry a content hash in their name: browsers
    // keep them instead of downloading the bundle again on every visit.
    root.use('/assets/*', async (c, next) => {
      await next();
      if (c.res.status === 200) c.header('cache-control', 'public, max-age=31536000, immutable');
    });
    root.use('/*', serveStatic({ root: clientDir }));
    // A file of an earlier build: with the page in its place, browsers would keep that for a year.
    root.get('/assets/*', (c) => c.text('Not found', 404));
    root.get('*', serveStatic({ path: path.join(clientDir, 'index.html') }));
    handle = getRequestListener(root.fetch);
    server.on('request', route);
  } else {
    // Development: Vite runs inside this process (middleware mode), sharing our port, including
    // its HMR websocket. Imported lazily so production never loads Vite.
    const { createServer: createVite } = await import('vite');
    // Other devices get a production build of the client once one matches the source (PM-203).
    const lanBundle = new LanBundle(
      path.join(config.dataDir, 'lan-client'),
      viteBuilder(path.join(here, '..')),
    );
    const vite = await createVite({
      configFile: path.join(here, '..', 'vite.config.ts'),
      server: { middlewareMode: true, hmr: { server } },
      appType: 'spa',
      plugins: [
        {
          // A plugin, not vite.watcher: Vite swaps in a new watcher when it restarts itself
          // (config or .env change), and this hook runs again for it.
          name: 'pm-lan-bundle-freshness',
          configureServer(dev) {
            lanBundle.changed();
            dev.watcher.on('all', () => lanBundle.changed());
          },
        },
      ],
    });
    const api = getRequestListener(root.fetch);
    handle = (req: IncomingMessage, res: ServerResponse) => {
      if (req.url?.startsWith('/api/') || req.url === '/api') api(req, res);
      // Whatever comes from another device carries this marker.
      else if (req.headers[LAN_HEADER] !== '1') vite.middlewares(req, res);
      else {
        // Through the site every request is a round trip too, so an older build beats 110 dev modules.
        const afar =
          req.headers[REMOTE_HEADER] !== undefined || req.headers[SITE_HEADER] !== undefined;
        void lanBundle.serve(req, res, afar).then(
          (served) => served || vite.middlewares(req, res),
          () => vite.middlewares(req, res),
        );
      }
    };
    server.on('request', route);
    server.on('close', () => void vite.close());
  }

  // A vendor's sign-in may come back under the short name. It gets what the long one gets: this computer only.
  const answer = traceRequests(handle);
  handle = (req, res) => {
    req.url = backPath(req.url);
    answer(req, res);
  };

  server.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code === 'EADDRINUSE') {
      releaseInstance(config.dataDir, process.pid);
      console.error(`${PORT_IN_USE_MARKER}: port ${config.port} is already in use.`);
      process.exit(1);
    }
    console.error('Server error:', error);
    process.exit(1);
  });

  server.listen(config.port, config.host, () => {
    console.log(
      `[server] listening on http://${config.host}:${config.port} (${config.isProduction ? 'production' : 'development'})`,
    );
  });

  // "localhost" resolves to ::1 first in browsers and Node, and Windows lets another app hold
  // this port on 0.0.0.0/:: next to our 127.0.0.1 (it would then answer localhost). Listening on
  // the IPv6 loopback too keeps localhost ours: the more specific address wins.
  const server6 = createServer();
  server6.on('request', route);
  server6.on('upgrade', (...args) => server.emit('upgrade', ...args)); // Vite HMR.
  server6.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code === 'EADDRNOTAVAIL' || error.code === 'EAFNOSUPPORT') return; // No IPv6.
    console.warn(
      `[server] could not also listen on [::1]:${config.port} (${error.code}); if localhost opens another app, use http://127.0.0.1:${config.port}`,
    );
  });
  server6.listen(config.port, '::1');

  // Stop agent processes first: desiredState stays 'running', so the next boot
  // relaunches supervised sessions and runs (reboot-proof by design).
  const shutdown = (again = false) => {
    api.accounts?.cancelPendingRemovals();
    void (async () => {
      try {
        await backups.stop();
        api.autoCheck.stop();
        api.workerMessenger.stop();
        api.routines.stop();
        api.telegram.stop();
        api.siteLink.stop();
        api.siteOpen.stop();
        api.servers.stop();
        await api.team.stop();
        await api.specialists.close();
        api.screenIcon.close();
        api.desktops.close();
        await Promise.all([api.browsers.close(), api.closePreviews()]);
        api.accounts?.stop();
        api.goalVerifier.stop();
        await api.cardLinkWriteBack.stop();
        await api.orchestrator.stop();
        await api.supervisor.shutdown();
      } finally {
        releaseInstance(config.dataDir, process.pid);
        server.close();
        server.closeAllConnections();
        server6.close();
        server6.closeAllConnections();
        db.close();
        if (again) startAgain();
        else process.exit(0);
      }
    })();
  };
  process.on('SIGINT', () => shutdown());
  process.on('SIGTERM', () => shutdown());

  // A stalled event loop freezes every request and terminal at once. Say so in the log, with
  // when and for how long, so a "the app hangs" report can be matched against what ran then.
  const loopDelay = monitorEventLoopDelay({ resolution: 20 });
  loopDelay.enable();
  // TEMP PM-1085 diagnosis: a sampling CPU profile runs all the time, and the one covering a
  // long block is saved under data/scratch. Removed once the remaining stall source is named.
  const profiler = new inspector.Session();
  profiler.connect();
  profiler.post('Profiler.enable');
  profiler.post('Profiler.setSamplingInterval', { interval: 10_000 });
  profiler.post('Profiler.start');
  const profileStop = () =>
    new Promise<inspector.Profiler.StopReturnType>((resolve, reject) =>
      profiler.post('Profiler.stop', (error, profile) =>
        error ? reject(error) : resolve(profile),
      ),
    );
  setInterval(() => {
    const worstMs = Math.round(loopDelay.max / 1e6);
    loopDelay.reset();
    if (worstMs >= 1000) {
      const memory = process.memoryUsage();
      const scanning = api.scanner.scanningProjectIds();
      const around = recentRequests(worstMs + 5000);
      console.warn(
        `${new Date().toISOString()} [perf] event loop was blocked for ${worstMs} ms; rss=${Math.round(memory.rss / 1048576)}MB heap=${Math.round(memory.heapUsed / 1048576)}MB` +
          (scanning.length ? `; scanning projects ${scanning.join(',')}` : '') +
          (around.length ? `; requests around it: ${around.join(' | ')}` : ''),
      );
      if (worstMs >= 1500) {
        void (async () => {
          try {
            const { profile } = await profileStop();
            const file = path.join(
              config.dataDir,
              'scratch',
              `loop-block-${Date.now()}.cpuprofile`,
            );
            mkdirSync(path.dirname(file), { recursive: true });
            appendFileSync(file, JSON.stringify(profile));
            console.warn(`[perf] saved the loop-block profile to ${file}`);
            // Keep only the newest few: 9,269 of them once filled the data drive (PM-1593).
            const dir = path.dirname(file);
            const reports = readdirSync(dir)
              .filter((name) => /^loop-block-\d+\.cpuprofile$/.test(name))
              .sort();
            for (const name of reports.slice(0, Math.max(0, reports.length - 20)))
              rmSync(path.join(dir, name), { force: true });
          } catch {
            // Diagnosis only; the monitor itself must never break the app.
          } finally {
            profiler.post('Profiler.start');
          }
        })();
      }
    }
  }, 5000).unref();

  watchLauncher(shutdown);
}

/** Ends the process so that the launcher starts it anew. It reads the line, not the exit code. */
function startAgain(): void {
  process.stderr.write(`${RESTART_MARKER}\n`, () => process.exit(0));
}

// Watchdog: if the launcher is killed hard (no chance to clean up), don't linger as an orphan.
// In dev our parent is the tsx watcher, which would otherwise outlive the launcher too.
function watchLauncher(shutdown: () => void): void {
  if (!launcherPid) return;
  setInterval(() => {
    if (isAlive(launcherPid)) return;
    // Release first: killing the watcher can cut our stdout pipe mid-shutdown.
    releaseInstance(config.dataDir, process.pid);
    console.log('[server] launcher is gone, shutting down');
    if (process.ppid !== launcherPid && process.ppid > 1) {
      try {
        process.kill(process.ppid); // The tsx watcher.
      } catch {
        // Already gone.
      }
    }
    shutdown();
  }, 3000).unref();
}

main().catch((error) => {
  console.error('Failed to start server:', error);
  process.exit(1);
});
