// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../api';
import { linksIn, namesIn } from '../../../shared/namedFiles';
import { ProjectOfChat } from './namedFiles';
import { Answer } from './SessionChat';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('takes for a file what looks like one', () => {
  expect(
    namesIn(
      'I ran `npm test`, changed `src/app.ts:12` and [the notes](docs/a.md), and drew **out/mug.png**. See `https://a.b/c.md`, https://a.b/d.png and `...`. Also `app.ts:3`, [b](file:///C:/w/b.ts#L2) and [c](mailto:a@b.c).',
    ),
  ).toEqual(['src/app.ts:12', 'app.ts:3', 'docs/a.md', 'file:///C:/w/b.ts#L2', 'out/mug.png']);
});

it('links the files that are there and shows the pictures, all asked for at once', async () => {
  const ask = vi.spyOn(api, 'namedFiles').mockResolvedValue([
    { name: 'src/app.ts:12', path: 'src/app.ts', folder: false, picture: null, changed: 1 },
    { name: 'out', path: 'out', folder: true, picture: null, changed: 1 },
    {
      name: './out/mug.png',
      path: 'out/mug.png',
      folder: false,
      picture: { width: 9, height: 9 },
      changed: 7,
    },
  ]);
  const { container } = render(
    <MemoryRouter>
      <ProjectOfChat value={4}>
        <Answer text={'Made ![a mug](./out/mug.png) for `src/app.ts:12`.'} />
        <Answer text={'Not `gone.md`. ![far](https://a.b/far.png)'} />
      </ProjectOfChat>
    </MemoryRouter>,
  );
  const link = await screen.findByRole('link', { name: 'src/app.ts:12' });
  expect(link.getAttribute('href')).toBe('/projects/4?tab=files&file=src%2Fapp.ts#L12');
  expect(screen.getByRole('link', { name: 'a mug' })).toBeTruthy();
  expect(screen.queryByRole('link', { name: 'gone.md' })).toBeNull();
  expect(screen.getByRole('link', { name: 'far' }).getAttribute('href')).toBe(
    'https://a.b/far.png',
  );
  // Nothing is loaded from the web by itself.
  expect([...container.querySelectorAll('img')].map((i) => i.getAttribute('src'))).toEqual([
    '/api/projects/4/raw?path=out%2Fmug.png&v=7',
  ]);
  expect(ask).toHaveBeenCalledTimes(1);
});

it('takes names with spaces and brackets from a link, and leaves other words alone', async () => {
  const files: Record<string, string> = {
    'my%20notes/old.md#L3-L5': 'my notes/old.md',
    'S:/My Work/my notes/old.md:4': 'my notes/old.md',
    'my notes/a.md': 'my notes/a.md',
    'app/[id]/(shop)/page.tsx': 'app/[id]/(shop)/page.tsx',
  };
  vi.spyOn(api, 'namedFiles').mockImplementation(async (_, names) =>
    names.flatMap((name) =>
      files[name] ? [{ name, path: files[name], folder: false, picture: null, changed: 1 }] : [],
    ),
  );
  const text =
    '[`one`](my%20notes/old.md#L3-L5) [two](S:/My Work/my notes/old.md:4) [three](<my notes/a.md>) ' +
    '[app/[id]/page](app/[id]/(shop)/page.tsx) [x](see a.b below) [web](https://a.b/c "Title")';
  const { container } = render(
    <MemoryRouter>
      <ProjectOfChat value={4}>
        <Answer text={text} />
      </ProjectOfChat>
    </MemoryRouter>,
  );
  await screen.findByRole('link', { name: 'one' });
  expect(
    [...container.querySelectorAll('a')].map((a) => [a.textContent, a.getAttribute('href')]),
  ).toEqual([
    ['one', '/projects/4?tab=files&file=my%20notes%2Fold.md#L3-L5'],
    ['two', '/projects/4?tab=files&file=my%20notes%2Fold.md#L4'],
    ['three', '/projects/4?tab=files&file=my%20notes%2Fa.md'],
    ['app/[id]/page', '/projects/4?tab=files&file=app%2F%5Bid%5D%2F(shop)%2Fpage.tsx'],
    ['https://a.b/c', 'https://a.b/c'],
  ]);
  expect(container.querySelector('a code')!.textContent).toBe('one');
  expect(container.textContent).toContain('[x](see a.b below)');
});

it('finds the web links of an answer as it draws them', () => {
  expect(
    linksIn(
      'See [the **plan**](https://a.test/plan), https://b.test/x?y=1. and `https://no.test`\n' +
        '```\ncurl https://no.test/2\n```\nAgain https://a.test/plan! [note](docs/a.md) ftp://no.test',
    ),
  ).toEqual([
    { url: 'https://a.test/plan', label: 'the plan' },
    { url: 'https://b.test/x?y=1', label: null },
  ]);
});
