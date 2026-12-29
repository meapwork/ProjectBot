/** As people see it: without regard to case in any script, and to how an accent is encoded. */
export const nameKey = (name: string): string => name.normalize('NFC').toLowerCase();
export const sameName = (a: string, b: string): boolean => nameKey(a) === nameKey(b);

const order = new Intl.Collator(undefined, { numeric: true });
/** The order of a list by name: 2 before 10, É beside E, and capitals no different. */
export const compareNames = (a: string, b: string): number => order.compare(a, b);
/** The database sorts by bytes, so what it gives is put in order here. */
export const byName = <T extends { name: string }>(rows: T[]): T[] =>
  rows.sort((a, b) => compareNames(a.name, b.name));
