import {
  useLayoutEffect,
  useId,
  useRef,
  type ReactNode,
  type Ref,
  type UIEventHandler,
} from 'react';
import { CloseIcon } from '../components/icons';

/** The heading accepts a downward swipe. Scrolling inside the sheet never closes it. */
export function PhoneSheet({
  title,
  children,
  onClose,
  scrollRef,
  onScroll,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  scrollRef?: Ref<HTMLDivElement>;
  onScroll?: UIEventHandler<HTMLDivElement>;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const drag = useRef<{ id: number; y: number } | null>(null);
  useLayoutEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      className="phone-sheet"
      ref={dialog}
      aria-labelledby={id}
      onClose={onClose}
      onClick={(event) => {
        if (event.target !== event.currentTarget) return;
        const { top, left, right, bottom } = event.currentTarget.getBoundingClientRect();
        const { clientX: x, clientY: y } = event;
        if (y < top || y > bottom || x < left || x > right) event.currentTarget.close();
      }}
    >
      <header
        onPointerDown={(event) => {
          if (!event.isPrimary || event.button !== 0 || (event.target as Element).closest('button'))
            return;
          drag.current = { id: event.pointerId, y: event.clientY };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onLostPointerCapture={() => {
          drag.current = null;
        }}
        onPointerUp={(event) => {
          const start = drag.current;
          if (start?.id === event.pointerId && event.clientY - start.y >= 56)
            dialog.current?.close();
          drag.current = null;
        }}
      >
        <h2 id={id}>{title}</h2>
        <button
          className="icon-round"
          type="button"
          aria-label={`Close ${title}`}
          onClick={() => dialog.current?.close()}
        >
          <CloseIcon size={20} />
        </button>
      </header>
      <div className="phone-sheet-scroll" ref={scrollRef} onScroll={onScroll}>
        {children}
      </div>
    </dialog>
  );
}
