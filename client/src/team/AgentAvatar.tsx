import crew from '../assets/crew.webp';

const COLUMNS = 4;
const ROWS = 3;

/** A small robot, always the same for the same agent: one of twelve on a single picture. Decorative:
 *  the name is next to it. */
export function AgentAvatar({ id, size = 48 }: { id: number; size?: number }) {
  const at = id % (COLUMNS * ROWS);
  const x = ((at % COLUMNS) / (COLUMNS - 1)) * 100;
  const y = (Math.floor(at / COLUMNS) / (ROWS - 1)) * 100;
  return (
    <span
      className="agent-avatar"
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        backgroundImage: `url(${crew})`,
        backgroundPosition: `${x}% ${y}%`,
      }}
    />
  );
}
