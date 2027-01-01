import { useEffect, useState } from 'react';

/** Chat text size: a per-device look, like OpenMausBot's Small / Medium / Large. */
export type ChatTextSize = 'small' | 'medium' | 'large';

const KEY = 'pb-chat-text-size';
const EVENT = 'pb-chat-text-size';

const SIZES: ChatTextSize[] = ['small', 'medium', 'large'];

export function readChatTextSize(): ChatTextSize {
  try {
    const value = localStorage.getItem(KEY);
    return value && SIZES.includes(value as ChatTextSize) ? (value as ChatTextSize) : 'medium';
  } catch {
    return 'medium';
  }
}

/** Medium is the stylesheet's own value, so it clears the attribute instead of overriding it. */
export function applyChatTextSize(size: ChatTextSize): void {
  const root = document.documentElement;
  if (size === 'medium') delete root.dataset.chatText;
  else root.dataset.chatText = size;
}

export function setChatTextSize(size: ChatTextSize): void {
  try {
    if (size === 'medium') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, size);
  } catch {
    // Storage blocked or full: the choice still applies for this visit.
  }
  applyChatTextSize(size);
  window.dispatchEvent(new Event(EVENT));
}

export function useChatTextSize(): [ChatTextSize, (size: ChatTextSize) => void] {
  const [size, setSize] = useState<ChatTextSize>(readChatTextSize);
  useEffect(() => {
    const sync = () => setSize(readChatTextSize());
    window.addEventListener(EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);
  return [size, setChatTextSize];
}
