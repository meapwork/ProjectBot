/** Lines added and removed by hunks. */
export function countLines(patch: string): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const line of patch.split('\n'))
    if (line.startsWith('+')) added++;
    else if (line.startsWith('-')) removed++;
  return { added, removed };
}
