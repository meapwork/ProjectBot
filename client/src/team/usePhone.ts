import { useSyncExternalStore } from 'react';

const phone = () => window.matchMedia?.('(max-width: 768px)');
const subscribe = (notify: () => void) => {
  const query = phone();
  query?.addEventListener?.('change', notify);
  return () => query?.removeEventListener?.('change', notify);
};
const isPhone = () => phone()?.matches ?? false;

/** Keep the list and chat in step with the CSS, including when the phone turns. */
export const usePhone = () => useSyncExternalStore(subscribe, isPhone);
