import { expect, it } from 'vitest';
import { openDb } from '../db.js';
import { insertProject } from '../store.js';
import { migrateTeam } from './schema.js';
import { type SessionPort, TeamService } from './service.js';
import { titleFrom } from './titles.js';

it('names a thread after its first message, and opens only one unnamed at a time', () => {
  const db = openDb(':memory:');
  migrateTeam(db);
  const projectId = insertProject(db, 'Shop', 'C:/shop');
  const team = new TeamService(db, {
    get: () => null,
    usage: () => null,
  } as unknown as SessionPort);
  const bot = team.createAgent(projectId, {
    name: 'Atlas',
    title: '',
    instructions: '',
    targets: [{ providerId: 'claude', model: null, reasoningEffort: null, accountId: null }],
    switchAtPercent: null,
    rules: null,
  });
  const name = (id: number) => team.team(projectId)[0]!.threads.find((t) => t.id === id)!.title;
  const first = team.createThread(bot.id);
  expect(team.createThread(bot.id).id).toBe(first.id);
  team.sendAsOwner(first.id, 'Fix the **prices**');
  expect(name(first.id)).toBe('Fix the prices');
  team.sendAsOwner(first.id, 'And the footer');
  expect(name(first.id)).toBe('Fix the prices');
  // The same words again get a title of their own: teammates address a thread by it.
  const second = team.createThread(bot.id);
  expect(second.id).not.toBe(first.id);
  team.sendAsOwner(second.id, 'fix the prices');
  expect(name(second.id)).toBe('fix the prices (2)');
  // The main one keeps its name.
  team.sendAsOwner(bot.threads[0]!.id, 'Hello');
  expect(name(bot.threads[0]!.id)).toBe('Main');
  db.close();
});

it.each([
  ['Read src/app.ts and "explain" it', 'Read src app.ts and explain it'],
  ['Compare the two pricing pages and tell me', 'Compare the two pricing pages…'],
  ['First line\nSecond', 'First line'],
  ['///', 'Thread'],
])('makes a short name out of %j', (text, title) => expect(titleFrom(text)).toBe(title));
