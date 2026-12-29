import { useEffect } from 'react';
import { SERVER_NAME } from '../onServer';

const APP = SERVER_NAME ? `ProjectBot on ${SERVER_NAME}` : 'ProjectBot';
let page = APP;
let waiting = 0;
const show = () => (document.title = waiting ? `(${waiting}) ${page}` : page);

/** How many things wait for the owner, in front of the title, where another tab shows it. */
export function setWaitingTitle(n: number): void {
  waiting = n;
  show();
}

/** Names the browser tab, which is also the first thing a screen reader says about a page. */
export function usePageTitle(...parts: (string | null | undefined)[]): void {
  const title = [...parts.filter(Boolean), APP].join(' · ');
  useEffect(() => {
    page = title;
    show();
    return () => {
      page = APP;
      show();
    };
  }, [title]);
}
