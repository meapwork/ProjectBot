// Run from the repository root. Every resource belongs to this test alone.
import { execFileSync } from 'node:child_process';
import console from 'node:console';
import process from 'node:process';
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';

const id = 'projectbot-check-' + randomUUID();
const docker = (...args) =>
  execFileSync('docker', args, { encoding: 'utf8', timeout: 90_000 }).trim();

if (process.platform !== 'linux') throw new Error('Run this check on Linux with Docker Engine.');
execFileSync('docker', ['build', '-f', 'deploy/Dockerfile', '-t', id, '.'], { stdio: 'inherit' });
try {
  const volume = docker('volume', 'create');
  try {
    for (const pass of [1, 2]) {
      // An isolated network keeps the check away from the owner's running server.
      const container = docker(
        'run',
        '-d',
        '--network',
        'none',
        // As in compose.yaml.
        '--security-opt',
        'seccomp=deploy/seccomp.json',
        '--security-opt',
        'no-new-privileges',
        '--cap-drop',
        'ALL',
        '--shm-size',
        '1g',
        '-v',
        volume + ':/home/node',
        id,
      );
      try {
        const inside = (...args) => docker('exec', container, ...args);
        const url = 'http://127.0.0.1:5480/api/health';
        for (let i = 0; ; i++) {
          const state = docker(
            'inspect',
            '--format',
            '{{.State.Status}} {{.State.Health.Status}}',
            container,
          );
          if (state === 'running healthy') break;
          if (!state.startsWith('running ') || i >= 90)
            throw new Error('Health check failed with ' + state);
          await wait(1000);
        }
        if (inside('id', '-u') === '0') throw new Error('Server is running as root');
        const status = inside(
          'curl',
          '-s',
          '-o',
          '/dev/null',
          '-w',
          '%{http_code}',
          '-H',
          'Host: invalid.test',
          url,
        );
        if (status !== '403') throw new Error('Unexpected Host was accepted');
        inside('test', '-s', '/home/node/data/projectbot.db');
        // The bots' browser, with the sandbox that keeps websites away from everything else.
        const page = inside(
          'timeout',
          '40',
          'chromium',
          '--headless=new',
          '--user-data-dir=/tmp/check',
          '--dump-dom',
          'data:text/html,<p>works</p>',
        );
        if (!page.includes('works'))
          throw new Error('The browser did not start. Does this system allow user namespaces?');
        const marker = '/home/node/projects/' + id;
        if (pass === 1) inside('touch', marker);
        else inside('test', '-f', marker);
      } finally {
        try {
          docker('stop', '-t', '60', container);
        } finally {
          docker('rm', '-f', container);
        }
      }
    }
    console.log(
      'The container passed both starts, the Host check, the browser and the volume check.',
    );
  } finally {
    docker('volume', 'rm', volume);
  }
} finally {
  docker('image', 'rm', id);
}
