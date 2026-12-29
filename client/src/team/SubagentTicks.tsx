import type { SpecialistView } from '../../../shared/specialists';
import { tickable, type ToolServer } from '../../../shared/toolServers';

export type Ticks = Record<number, string[]>;
export const ticksOf = (server: ToolServer): Ticks =>
  // Without those it does not offer any more.
  Object.fromEntries(
    server.subagents.map((s) => [s.id, s.tools.filter((t) => server.tools.includes(t))]),
  );

const whyNot = (subagent: SpecialistView): string | null =>
  subagent.access === 'read' ? 'It may only read' : null;

/** Which tools of a connected server each subagent may use. Nobody is asked while it works, so none is ticked
 *  until the owner does it. */
export function SubagentTicks({
  subagents,
  tools,
  ticks,
  onChange,
}: {
  subagents: SpecialistView[];
  tools: string[];
  ticks: Ticks;
  onChange: (ticks: Ticks) => void;
}) {
  if (!subagents.length) return null;
  const usable = tickable(tools);
  const given = subagents.filter((s) => ticks[s.id]?.length && !whyNot(s));
  return (
    <details className="subagent-ticks">
      <summary>Subagents that may use it: {given.map((s) => s.name).join(', ') || 'none'}</summary>
      <p className="muted">
        Tick a tool and the subagent uses it without asking you. It has it only while it works for a
        bot that may use this server too.
      </p>
      {subagents.map((s) => {
        const no = whyNot(s);
        const its = ticks[s.id] ?? [];
        return (
          <fieldset key={s.id} disabled={!!no}>
            <legend>{s.name}</legend>
            {no ? (
              <small className="muted">{no}</small>
            ) : (
              <div className="bot-rules-who">
                {usable.map((t) => (
                  <label key={t}>
                    <input
                      type="checkbox"
                      checked={its.includes(t)}
                      onChange={(e) =>
                        onChange({
                          ...ticks,
                          [s.id]: e.target.checked ? [...its, t] : its.filter((x) => x !== t),
                        })
                      }
                    />
                    <code>{t}</code>
                  </label>
                ))}
              </div>
            )}
          </fieldset>
        );
      })}
    </details>
  );
}
