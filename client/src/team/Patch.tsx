export function Lines({ added, removed }: { added: number; removed: number }) {
  return (
    <span className="change-lines">
      {added > 0 && (
        <span className="is-added" aria-label={`${added} added`}>
          +{added}
        </span>
      )}
      {removed > 0 && (
        <span className="is-removed" aria-label={`${removed} removed`}>
          −{removed}
        </span>
      )}
    </span>
  );
}

/** The lines that go and come. Marked with a sign too, not only by colour. */
export function Patch({ text }: { text: string }) {
  return (
    <pre className="patch" tabIndex={0}>
      {text.split('\n').map((line, i) => {
        if (line.startsWith('@@')) return i > 0 && <span key={i} className="patch-gap" />;
        if (line.startsWith('\\')) return null;
        const kind = line[0] === '+' ? 'is-added' : line[0] === '-' ? 'is-removed' : '';
        return (
          <span key={i} className={kind}>
            {line || ' '}
            {'\n'}
          </span>
        );
      })}
    </pre>
  );
}
