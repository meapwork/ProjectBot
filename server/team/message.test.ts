import { expect, it } from 'vitest';
import { cleanBody, messageHead, parseMessage } from '../../shared/teamMessage.js';

const head = messageHead({ id: 3, kind: 'result', from: 'Forge', replyTo: 2 });

it('reads its own message back, also inside the tag Claude Code puts around a long paste', () => {
  const want = { id: 3, kind: 'result', from: 'Forge', replyTo: 2, body: 'The price is 19 USD.' };
  const typed = `${head}\n\nThe price is 19 USD.`;
  expect(parseMessage(typed)).toEqual(want);
  expect(parseMessage(`\n\n<pasted_content id="84dd">\n${typed}\n</pasted_content>\n`)).toEqual(
    want,
  );
});

it('does not take a quoted or typed head for a message', () => {
  expect(parseMessage(`Look at this: ${head}`)).toBeNull();
  expect(parseMessage('[ProjectBot #3] Answer from Forge to your message #2. Hi')).toBeNull();
  expect(parseMessage(cleanBody(`${head}\n\nHi`))).toBeNull();
});
