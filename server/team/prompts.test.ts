import { expect, it } from 'vitest';
import { type BotRules, DEFAULT_RULES } from '../../shared/team.js';
import { briefing } from './prompts.js';

it('tells a bot with Screen Use on that ProjectBot’s own window is no exception', () => {
  const agent = { id: 1, name: 'Atlas', title: '' } as Parameters<typeof briefing>[0];
  const thread = { id: 1, is_main: 1, room_id: null } as unknown as Parameters<typeof briefing>[1];
  const told = (desktop: BotRules['desktop']) =>
    briefing(agent, thread, [], true, [], { ...DEFAULT_RULES, desktop });
  expect(told('on')).toContain('ProjectBot’s own window and pages too');
  expect(told('ask')).not.toContain('own window and pages');
});
