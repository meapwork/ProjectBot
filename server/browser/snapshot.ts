// A page as a bot reads it: the accessibility tree as indented lines, with a ref on everything it can
// use. Shorter than the page's code, and it says what a screen reader would say.

interface AxValue {
  value?: unknown;
}
export interface AxNode {
  nodeId: string;
  parentId?: string;
  ignored?: boolean;
  role?: AxValue;
  name?: AxValue;
  value?: AxValue;
  properties?: { name: string; value: AxValue }[];
  childIds?: string[];
  backendDOMNodeId?: number;
}

const USABLE =
  /^(button|link|textbox|searchbox|combobox|checkbox|radio|switch|slider|spinbutton|tab|menuitem|menuitemcheckbox|menuitemradio|option|treeitem|listbox|DisclosureTriangle)$/;
/** Say nothing themselves: their children stand in their place. */
const PLAIN =
  /^(none|generic|presentation|RootWebArea|InlineTextBox|LineBreak|LayoutTable\w*|rowgroup|paragraph|Section|Abbr|strong|emphasis|time|LabelText)$/;
const TEXT_CHARS = 400;

const clean = (v: unknown) =>
  String(v ?? '')
    .replace(/\s+/g, ' ')
    .trim();
const clip = (text: string) => (text.length > TEXT_CHARS ? `${text.slice(0, TEXT_CHARS)}…` : text);

/** Lines for one document. `ref` hands out the name of a node the bot may use. */
export function snapshotLines(
  nodes: AxNode[],
  /** Fields whose contents stay out of it. */
  secret: ReadonlySet<number>,
  ref: (backendId: number, name: string, role: string, disabled: boolean) => string,
): string[] {
  const byId = new Map(nodes.map((n) => [n.nodeId, n]));
  const lines: string[] = [];
  const walk = (node: AxNode, depth: number, inside: string): void => {
    const role = String(node.role?.value ?? '');
    const name = clip(clean(node.name?.value));
    const kids = (childDepth: number, said: string) => {
      for (const id of node.childIds ?? []) {
        const child = byId.get(id);
        if (child) walk(child, childDepth, said);
      }
    };
    if (role === 'StaticText') {
      // A link's or heading's words are in its name already.
      if (name && !inside.includes(name)) lines.push(`${'  '.repeat(depth)}${name}`);
      return;
    }
    if (role === 'InlineTextBox') return;
    const props = new Map((node.properties ?? []).map((p) => [p.name, p.value.value]));
    const usable =
      !node.ignored &&
      node.backendDOMNodeId !== undefined &&
      (USABLE.test(role) || (props.get('focusable') === true && role !== 'RootWebArea'));
    if (node.ignored || (!usable && (PLAIN.test(role) || !role))) return kids(depth, inside);
    const hidden = secret.has(node.backendDOMNodeId ?? -1);
    const notes = [
      usable ? `[${ref(node.backendDOMNodeId!, name, role, props.get('disabled') === true)}]` : '',
      props.get('level') ? `level ${String(props.get('level'))}` : '',
      props.get('checked') === 'true' || props.get('checked') === true ? 'checked' : '',
      props.get('checked') === 'mixed' ? 'partly checked' : '',
      props.get('selected') === true ? 'selected' : '',
      props.get('expanded') === true ? 'open' : props.get('expanded') === false ? 'closed' : '',
      props.get('disabled') === true ? 'disabled' : '',
      props.get('required') === true ? 'required' : '',
      props.get('focused') === true ? 'focused' : '',
      hidden
        ? 'filled in'
        : clean(node.value?.value) && clean(node.value?.value) !== name
          ? `value "${clip(clean(node.value?.value))}"`
          : '',
    ].filter(Boolean);
    lines.push(
      `${'  '.repeat(depth)}- ${role}${name ? ` "${name}"` : ''}${notes.length ? ` ${notes.join(', ')}` : ''}`,
    );
    if (!hidden) kids(depth + 1, name || inside);
  };
  for (const node of nodes) if (!node.parentId || !byId.has(node.parentId)) walk(node, 0, '');
  return lines;
}

/** A part of the lines that fits in one answer, and how to get the rest. */
export function pageOf(
  lines: string[],
  { from = 1, find, chars }: { from?: number; find?: string; chars: number },
): string {
  if (find) {
    const wanted = find.toLowerCase();
    const hits = lines.flatMap((line, i) =>
      line.toLowerCase().includes(wanted) ? [`${i + 1}: ${line.trim()}`] : [],
    );
    if (!hits.length) return `Nothing on the page has "${find}".`;
    const shown = fit(hits, chars);
    return `${shown.join('\n')}${shown.length < hits.length ? `\n(${hits.length - shown.length} more)` : ''}`;
  }
  if (!lines.length)
    return '(The page is empty, or draws everything as a picture. browser_look shows it.)';
  const shown = fit(lines.slice(from - 1), chars);
  const end = from - 1 + shown.length;
  return `${shown.join('\n')}${end < lines.length ? `\n(Lines ${from} to ${end} of ${lines.length}. browser_read with from: ${end + 1} has the next ones.)` : ''}`;
}

/** What a second look at the same page has that the first had not, and the other way round. Null: so much
 *  is different that the whole page says it better. */
export function changesOf(before: string[], now: string[], chars: number): string | null {
  const count = new Map<string, number>();
  for (const line of before) count.set(line, (count.get(line) ?? 0) + 1);
  const added = now.flatMap((line, i) => {
    const left = count.get(line) ?? 0;
    if (!left) return [`${i + 1}: ${line.trim()}`];
    count.set(line, left - 1);
    return [];
  });
  const gone = before.flatMap((line) => {
    const left = count.get(line) ?? 0;
    if (!left) return [];
    count.set(line, left - 1);
    return [line.trim()];
  });
  if (!added.length && !gone.length) return 'Nothing on it changed.';
  const text = [
    ...(added.length ? ['New or different, with the line number:', ...added] : []),
    ...(gone.length ? ['No longer there:', ...gone] : []),
  ].join('\n');
  return text.length > chars ? null : text;
}

function fit(lines: string[], chars: number): string[] {
  let size = 0;
  const end = lines.findIndex((line) => (size += line.length + 1) > chars);
  return end === -1 ? lines : lines.slice(0, Math.max(1, end));
}
