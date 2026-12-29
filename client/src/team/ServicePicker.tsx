import { useState } from 'react';
import { KNOWN_SERVICES, type KnownService } from '../../../shared/toolCatalog';
import { ServiceIcon } from '../components/ServiceIcon';
import { findApps } from './findApps';

export type ServiceChoice = KnownService | 'craft-anything' | null;

const showCraft = (query: string) => {
  const words = query.trim().toLowerCase();
  return !words || 'craft anything'.includes(words) || 'rebuild from a look'.includes(words);
};

/** How many are shown before a search: the popular ones and the first groups. The whole list is slow to draw. */
const SHOWN = 60;

/** The first step of connecting: a service by name. `null` is one that is not in the list. */
export function ServicePicker({ onPick }: { onPick: (service: ServiceChoice) => void }) {
  const [query, setQuery] = useState('');
  const { now, later } = query.trim()
    ? findApps(query)
    : { now: KNOWN_SERVICES.slice(0, SHOWN), later: [] };
  const more = query.trim() ? 0 : KNOWN_SERVICES.length - now.length;
  const craft = showCraft(query);
  return (
    <>
      <input
        type="search"
        className="input"
        aria-label="Search services"
        placeholder="Search services"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        // The form around it is not ready yet.
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          if (!query.trim()) return;
          if (craft && now.length === 0) onPick('craft-anything');
          else if (now.length === 1) onPick(now[0]!);
        }}
      />
      <ul className="service-list" aria-label="Services">
        {craft && (
          <li>
            <button type="button" onClick={() => onPick('craft-anything')}>
              <ServiceIcon name="craft-anything" size={22} />
              <strong>Craft Anything</strong>
              <span>Study a website, app or game, then build your own</span>
            </button>
          </li>
        )}
        {now.map((s) => (
          <li key={s.name}>
            <button type="button" onClick={() => onPick(s)}>
              <ServiceIcon name={s.name} size={22} />
              <strong>{s.label}</strong>
              <span>{s.about}</span>
            </button>
          </li>
        ))}
        {later.map((s) => (
          <li key={s.label} className="service-later">
            <ServiceIcon name={s.label} size={20} />
            <strong>{s.label}</strong>
            <span>Not possible here yet. {s.why}</span>
          </li>
        ))}
        {!now.length && !later.length && <li className="muted">Not in this list.</li>}
        {more > 0 && <li className="muted">{more} more. Search for one by its name.</li>}
      </ul>
      <button type="button" className="btn" onClick={() => onPick(null)}>
        Something else, by its command or address
      </button>
    </>
  );
}
