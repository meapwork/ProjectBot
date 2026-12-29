/** A new thread until its first message gives it a name. */
export const UNNAMED = 'New thread';

/** A short name out of a message: its first words, without what an address cannot hold. */
export function titleFrom(text: string): string {
  const words = text
    .trim()
    .split('\n')[0]!
    .replace(/[`*_#"/\\[\]<>]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (words.length <= 32) return words || 'Thread';
  const cut = words.slice(0, 32);
  return `${cut.slice(0, cut.lastIndexOf(' ') > 12 ? cut.lastIndexOf(' ') : 32)}…`;
}
