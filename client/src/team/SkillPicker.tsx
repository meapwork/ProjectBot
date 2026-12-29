import { useEffect, useId, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Link } from 'react-router';
import type { Skill } from '../../../shared/skills';
import { SkillIcon } from '../components/icons';
import { teamApi } from './teamApi';

/** What the owner is looking for: a "/" and what follows it, when that is all there is. */
const wanted = (text: string): string | null =>
  /^\/([^\n]{0,40})$/.exec(text)?.[1]!.toLowerCase() ?? null;

/** Skills whose name has a word that begins like this. */
export const fitting = (skills: Skill[], words: string): Skill[] =>
  skills.filter((s) => ` ${s.name.toLowerCase()}`.includes(` ${words.trim()}`));

/** In words, not as a command: several of the bots' programs have commands of their own that begin with "/". */
export const asWords = (s: Skill) => `Use the skill “${s.name}”. `;

/**
 * Lists the skills when a message begins with "/". `bots`: who gets the message, for the skills all of them
 * may use. While nothing fits, the box is as if this were not here.
 */
export function useSkillPicker(
  text: string,
  setText: (text: string) => void,
  projectId: number,
  bots: number[],
): { onKeyDown: (e: KeyboardEvent) => boolean; list: ReactNode; box: object } {
  const [skills, setSkills] = useState<Skill[] | null>(null);
  const [at, setAt] = useState(0);
  const [closed, setClosed] = useState(false);
  const id = useId();
  const words = wanted(text);
  const asks = words !== null;
  useEffect(() => {
    if (!asks) return;
    let here = true;
    teamApi.skills(projectId).then(
      (all) => here && setSkills(all),
      () => here && setSkills([]),
    );
    return () => {
      here = false;
    };
  }, [asks, projectId]);
  if (!asks && closed) setClosed(false);

  const mine =
    skills?.filter(({ usedBy }) => usedBy === 'all' || bots.every((b) => usedBy.includes(b))) ?? [];
  const fit = words === null ? [] : fitting(mine, words);
  const none = !!skills && !mine.length && words === '';
  const open = asks && !closed && (fit.length > 0 || none);
  const current = Math.min(at, fit.length - 1);
  const pick = (s: Skill) => {
    setText(asWords(s));
    setAt(0);
  };
  const onKeyDown = (e: KeyboardEvent): boolean => {
    if (!open || e.nativeEvent.isComposing) return false;
    if (e.key === 'Escape') setClosed(true);
    else if (!fit.length) return false;
    else if (e.key === 'ArrowDown') setAt((current + 1) % fit.length);
    else if (e.key === 'ArrowUp') setAt((current - 1 + fit.length) % fit.length);
    else if ((e.key === 'Enter' && !e.shiftKey) || (e.key === 'Tab' && !e.shiftKey))
      pick(fit[current]!);
    else return false;
    e.preventDefault();
    e.stopPropagation();
    return true;
  };
  return {
    onKeyDown,
    box:
      open && fit.length
        ? {
            'aria-autocomplete': 'list',
            'aria-controls': id,
            'aria-activedescendant': `${id}-${fit[current]!.id}`,
          }
        : {},
    list: open && (
      <div className="skill-picker">
        {none ? (
          <p>
            No skills yet. A skill is how you want one kind of work done.{' '}
            <Link to="/marketplace?tab=skills">Add one</Link>
          </p>
        ) : (
          <>
            <ul id={id} role="listbox" aria-label="Skills">
              {fit.map((s, i) => (
                <li
                  key={s.id}
                  id={`${id}-${s.id}`}
                  role="option"
                  aria-selected={i === current}
                  ref={i === current ? (el) => el?.scrollIntoView?.({ block: 'nearest' }) : null}
                  // The box keeps the keyboard.
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseMove={() => i !== current && setAt(i)}
                  onClick={() => pick(s)}
                >
                  <span className="skill-picker-icon" aria-hidden="true">
                    <SkillIcon size={16} />
                  </span>
                  <span className="skill-picker-text">
                    <strong>{s.name}</strong>
                    <span>{s.when}</span>
                  </span>
                </li>
              ))}
            </ul>
            <span className="sr-only" role="status">
              {fit.length === 1 ? '1 skill' : `${fit.length} skills`}
            </span>
          </>
        )}
      </div>
    ),
  };
}
