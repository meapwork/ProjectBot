import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

/** Tests that start real programs. */
const PROGRAMS = [
  'server/accounts/apiKeys.test.ts',
  'server/accounts/homes.test.ts',
  'server/accounts/keys.test.ts',
  'server/accounts/linked.test.ts',
  'server/accounts/service.test.ts',
  'server/accounts/whyNot.test.ts',
  'server/agents/**/*.test.ts',
  'server/toolServers/**/*.test.ts',
  'server/boardBridge.test.ts',
  'server/browser/browser.test.ts',
  'server/browser/engine.test.ts',
  'server/browser/lend.test.ts',
  'server/vault/vault.test.ts',
  'server/desktop/helper.test.ts',
  'server/launcherEntry.test.ts',
  'server/orchestrator/processRecovery.test.ts',
  'server/routines/check.test.ts',
  'server/serverRecovery.test.ts',
  'server/servers.test.ts',
  'server/specialists/direct.test.ts',
  'server/specialists/events.test.ts',
  'server/specialists/service.test.ts',
];

// The client is served by our own Node server (server/index.ts) — Vite runs in middleware
// mode during development, so there is no separate Vite dev server or port.
export default defineConfig({
  root: 'client',
  plugins: [react(), tailwindcss()],
  resolve: {
    // "@/..." -> client/src (also used by shadcn-registry components such as Rare UI).
    alias: { '@': fileURLToPath(new URL('./client/src', import.meta.url)) },
  },
  build: {
    outDir: '../dist/client',
    emptyOutDir: true,
  },
  test: {
    root: '.',
    // File-heavy tests take ~0.3s alone but over 5s (the default) when all 185 files run at once
    // on the slow S: drive with agents busy; a real hang still fails, at 15s.
    testTimeout: 15_000,
    globalSetup: 'scripts/testTemp.mjs',
    // Never the real logins ProjectManager keeps on this computer.
    env: {
      PROJECTMANAGER_DATA: '.temp/no-projectmanager',
      // Nor the owner's GitHub: gh would also ask it over the internet before each start of a program.
      GH_CONFIG_DIR: fileURLToPath(new URL('./.temp/no-gh', import.meta.url)),
      GH_TOKEN: '',
    },
    projects: [
      {
        extends: true,
        test: {
          name: 'quick',
          include: ['server/**/*.test.ts', 'shared/**/*.test.ts', 'client/**/*.test.{ts,tsx}'],
          exclude: PROGRAMS,
          setupFiles: ['client/testSetup.ts'],
          sequence: { groupOrder: 0 },
        },
      },
      // Afterwards and one file at a time: these wait for real programs, which come too late when
      // the other tests take all of the computer (PM-1697).
      {
        extends: true,
        test: {
          name: 'programs',
          include: PROGRAMS,
          fileParallelism: false,
          testTimeout: 60_000,
          hookTimeout: 60_000,
          sequence: { groupOrder: 1 },
        },
      },
    ],
  },
});
