// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { BotAsk } from '../../../shared/team';
import { AskCard } from './AskCard';
import { teamApi } from './teamApi';

const ask = {
  id: 'q-1',
  kind: 'question',
  title: '',
  detail: '',
  questions: [
    { id: 'where', question: 'Where?', several: false, options: [{ label: 'Berlin' }] },
    { id: 'why', question: 'Why?', several: false, options: [] },
  ],
} as unknown as BotAsk;
const why = () => screen.getByLabelText<HTMLInputElement>('Your own answer to: Why?');
const show = (threadId = 1, question = 'Why?') =>
  render(
    <AskCard
      threadId={threadId}
      ask={{ ...ask, questions: [ask.questions[0]!, { ...ask.questions[1]!, question }] }}
      name="Atlas"
      act={(send) =>
        send().then(
          () => undefined,
          () => undefined,
        )
      }
    />,
  );

afterEach(() => {
  cleanup();
  sessionStorage.clear();
});

it('keeps an answer that was begun, for this question only', () => {
  const first = show();
  fireEvent.click(screen.getByLabelText('Berlin'));
  fireEvent.change(why(), { target: { value: 'Because of the river' } });
  first.unmount();
  // Another bot, and a new session of this one, count their questions from the start too.
  const other = show(2);
  expect(why().value).toBe('');
  other.unmount();
  const later = show(1, 'How?');
  expect(screen.getByLabelText<HTMLInputElement>(/How/).value).toBe('');
  later.unmount();
  show();
  expect(why().value).toBe('Because of the river');
  expect(screen.getByLabelText<HTMLInputElement>('Berlin').checked).toBe(true);
});

it('forgets it once it has arrived, and not before', async () => {
  const send = vi.spyOn(teamApi, 'answerAsk').mockRejectedValueOnce(new Error('No answer'));
  const card = show();
  fireEvent.click(screen.getByLabelText('Berlin'));
  fireEvent.change(why(), { target: { value: 'The river' } });
  const button = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Answer' });
  fireEvent.click(button());
  await waitFor(() => expect(button().disabled).toBe(false));
  expect(send).toHaveBeenCalledWith(1, 'q-1', true, { where: 'Berlin', why: 'The river' });
  card.unmount();
  show();
  expect(why().value).toBe('The river');
  send.mockResolvedValueOnce({} as never);
  fireEvent.click(button());
  await waitFor(() => expect(sessionStorage).toHaveLength(0));
});
