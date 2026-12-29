import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { expect, it } from 'vitest';

const read = (name: string) => readFileSync(new URL(`../deploy/${name}`, import.meta.url), 'utf8');

it('uses the Linux host loopback and keeps one home over restarts', () => {
  const compose = parse(read('compose.yaml'));
  const app = compose.services.projectbot;
  expect(app.network_mode).toBe('host');
  expect(app.ports).toBeUndefined();
  expect(app.privileged).toBeUndefined();
  expect(app.volumes).toEqual(['home:/home/node']);
  expect(app.environment.HOST).toBeUndefined();
  expect(app.environment.PB_STARTS_AGAIN).toBe('1');
  expect(app.restart).toBe('unless-stopped');
  expect(app.build).toEqual({ context: '..', dockerfile: 'deploy/Dockerfile' });
  const image = read('Dockerfile');
  expect(image).toContain('HOST=127.0.0.1');
  expect(image).toContain('DATA_DIR=/home/node/data');
  expect(image).toContain('USER node');
  expect(image).toContain('dist/server/index.js');
  expect(image).toContain('/api/health');
});

it('lets the browser build its sandbox and takes everything else away', () => {
  const app = parse(read('compose.yaml')).services.projectbot;
  expect(app.security_opt).toEqual(['seccomp=./seccomp.json', 'no-new-privileges']);
  expect(app.cap_drop).toEqual(['ALL']);
  const refused = JSON.parse(read('seccomp.json')).syscalls[0].names;
  expect(refused).toEqual(
    expect.arrayContaining(['mount', 'bpf', 'init_module', 'setns', 'ptrace']),
  );
  for (const needed of ['clone', 'clone3', 'unshare', 'chroot'])
    expect(refused).not.toContain(needed);
});

it('limits the build to source inputs and includes the runtime helpers', () => {
  const rules = read('Dockerfile.dockerignore').trim().split(/\r?\n/);
  expect(rules[0]).toBe('**');
  for (const rule of rules.filter((line) => line.startsWith('!'))) {
    expect(rule).toMatch(
      /^!(client\/|shared\/|server\/|scripts\/|package(-lock)?\.json$|tsconfig(\.server)?\.json$|vite\.config\.ts$)/,
    );
  }
  const image = read('Dockerfile');
  for (const path of [
    'server/sops.default.yml',
    'scripts/board-mcp.mjs',
    'scripts/claude-session-hook.mjs',
    'scripts/claude-statusline.mjs',
    'scripts/install-tool.mjs',
  ]) {
    expect(rules).toContain('!' + path);
    expect(image).toContain(path);
    expect(read('../' + path).length).toBeGreaterThan(0);
  }
});
