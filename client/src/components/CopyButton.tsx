import { useEffect, useState } from 'react';
import { copyText } from '../lib/copyText';
import { CheckIcon, CopyIcon } from './icons';

/** Copies something written in a conversation. */
export function CopyButton({ text, what }: { text: string; what: string }) {
  const [said, setSaid] = useState('');
  useEffect(() => {
    if (!said) return;
    const timer = setTimeout(() => setSaid(''), 2000);
    return () => clearTimeout(timer);
  }, [said]);
  return (
    <span className={`copy-button${said ? ' has-said' : ''}`}>
      <button
        type="button"
        aria-label={`Copy ${what}`}
        title={`Copy ${what}`}
        onClick={() => void copyText(text).then((ok) => setSaid(ok ? 'Copied' : 'Could not copy'))}
      >
        {said === 'Copied' ? <CheckIcon size={16} /> : <CopyIcon size={16} />}
      </button>
      <span role="status">{said}</span>
    </span>
  );
}
