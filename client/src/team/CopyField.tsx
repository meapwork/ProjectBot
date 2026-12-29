import { useId, useState } from 'react';
import { copyText } from '../lib/copyText';

/** Text to take elsewhere: selected on focus, with a button that copies it. */
export function CopyField({
  label,
  value,
  lines = 1,
}: {
  label: string;
  value: string;
  lines?: number;
}) {
  const [said, setSaid] = useState('');
  const id = useId();
  const shared = {
    id,
    className: 'input',
    readOnly: true,
    value,
    onFocus: (e: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => e.target.select(),
  };
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="hook-copy">
        {lines > 1 ? (
          <textarea {...shared} rows={lines} spellCheck={false} wrap="off" />
        ) : (
          <input {...shared} />
        )}
        <button
          type="button"
          className="btn"
          aria-label={`Copy the ${label.toLowerCase()}`}
          onClick={() =>
            void copyText(value).then((ok) => setSaid(ok ? 'Copied' : 'Select it and copy by hand'))
          }
        >
          <span aria-live="polite">{said || 'Copy'}</span>
        </button>
      </div>
    </div>
  );
}
