// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { renderText } from './SessionChat';

afterEach(cleanup);

it('draws no empty lines beside a block, and keeps those between paragraphs', () => {
  const { container } = render(
    <div>
      {renderText('One.\n\nTwo.\n\n```ts\nlet a;\n\nlet b;\n```\n\nThree.\n\n- item\n\nFour.\n')}
    </div>,
  );
  const words = [...container.firstElementChild!.childNodes].map((n) => n.textContent);
  expect(words[0]).toBe('One.\n\nTwo.');
  expect(words[1]).toContain('let a;\n\nlet b;');
  expect(words.slice(2)).toEqual(['Three.', 'item', 'Four.']);
});
