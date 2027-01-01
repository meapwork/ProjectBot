import { useEffect, useRef, useState } from 'react';
import { fileWords } from '../../../shared/messageFiles';
import {
  REACTIONS,
  type ChatReference,
  type MessagePart,
  type Reaction,
  type TeamDelivery,
} from '../../../shared/team';
import { ContextMenu, type ContextMenuItem } from '../components/ContextMenu';
import {
  BellIcon,
  BranchIcon,
  ChannelIcon,
  ChevronRightIcon,
  CopyIcon,
  MoreIcon,
  PencilIcon,
  PinIcon,
  ReplyIcon,
  SmileIcon,
  SpeakerIcon,
  StopIcon,
  TrashIcon,
} from '../components/icons';
import { copyText } from '../lib/copyText';
import { teamApi } from './teamApi';
import { usePhone } from './usePhone';

const labels: Record<Reaction, string> = {
  like: 'Like',
  love: 'Love',
  laugh: 'Laugh',
  surprised: 'Surprised',
  thanks: 'Thanks',
  dislike: 'Dislike',
};

function ReactionIcon({ which }: { which: Reaction }) {
  switch (which) {
    case 'like':
      return (
        <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="11" fill="#1877f2" />
          <path
            fill="#ffffff"
            d="M7.2 10.8h2.2v6.4H7.2a.8.8 0 0 1-.8-.8v-4.8c0-.44.36-.8.8-.8Zm3.4.3 2.15-4.3c.26-.52.88-.77 1.43-.55.55.22.82.84.66 1.42l-.68 2.43h3.06c.96 0 1.66.9 1.44 1.84l-.95 4.02a1.6 1.6 0 0 1-1.56 1.24H10.6v-6.1Z"
          />
        </svg>
      );
    case 'love':
      return (
        <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="11" fill="#f33e58" />
          <path
            fill="#ffffff"
            d="M12 17.6c-.25 0-.5-.08-.7-.24C8.45 15.1 6.5 13.3 6.5 10.75a3.25 3.25 0 0 1 5.5-2.34 3.25 3.25 0 0 1 5.5 2.34c0 2.55-1.95 4.35-4.8 6.61-.2.16-.45.24-.7.24Z"
          />
        </svg>
      );
    case 'laugh':
      return (
        <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="11" fill="#f7b125" />
          <path
            fill="none"
            stroke="#2a1d06"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="1.8"
            d="m6.8 8.7 2.8 1.4-2.8 1.4M17.2 8.7l-2.8 1.4 2.8 1.4"
          />
          <path
            fill="#2a1d06"
            d="M6.8 13.2h10.4c.3 0 .52.27.46.57A5.8 5.8 0 0 1 12 18.6a5.8 5.8 0 0 1-5.66-4.83.47.47 0 0 1 .46-.57Z"
          />
          <path fill="#f33e58" d="M9.4 16.5a3.2 3.2 0 0 1 5.2 0 5.5 5.5 0 0 1-5.2 0Z" />
        </svg>
      );
    case 'surprised':
      return (
        <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="11" fill="#f7b125" />
          <path
            fill="none"
            stroke="#2a1d06"
            strokeLinecap="round"
            strokeWidth="1.5"
            d="M7 7.4c.9-.8 2-.9 2.9-.5M17 7.4c-.9-.8-2-.9-2.9-.5"
          />
          <ellipse cx="8.6" cy="10.4" rx="1.2" ry="1.6" fill="#2a1d06" />
          <ellipse cx="15.4" cy="10.4" rx="1.2" ry="1.6" fill="#2a1d06" />
          <ellipse cx="12" cy="15.8" rx="2.3" ry="3" fill="#2a1d06" />
        </svg>
      );
    case 'thanks':
      return (
        <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="11" fill="#8b5cf6" />
          <path
            fill="#ffffff"
            d="M11.45 6.4c-.46-.22-1 .02-1.15.5l-1.9 6.05-1.95 1.7a.8.8 0 0 0 .03 1.2l1.25 1.05a.8.8 0 0 0 1.08-.04l2.64-2.8V6.4Zm1.1 0v7.66l2.64 2.8a.8.8 0 0 0 1.08.04l1.25-1.05a.8.8 0 0 0 .03-1.2l-1.95-1.7-1.9-6.05a.86.86 0 0 0-1.15-.5Z"
          />
        </svg>
      );
    case 'dislike':
      return (
        <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="11" fill="#e04f5f" />
          <path
            fill="#ffffff"
            d="M16.8 13.2h-2.2V6.8h2.2c.44 0 .8.36.8.8v4.8a.8.8 0 0 1-.8.8Zm-3.4-.3-2.15 4.3a1.1 1.1 0 0 1-1.43.55 1.1 1.1 0 0 1-.66-1.42l.68-2.43H6.78a1.48 1.48 0 0 1-1.44-1.84l.95-4.02A1.6 1.6 0 0 1 7.85 6.8h5.55v6.1Z"
          />
        </svg>
      );
  }
}

export function messageText(m: TeamDelivery, part: string): string {
  if (part === 'body') return m.body || fileWords(m.files ?? []);
  if (part === 'answer' || part === m.answerId) return m.answer ?? '';
  return m.replies?.find((r) => r.id === part)?.text ?? '';
}

type Action =
  'reply' | 'react' | 'copy' | 'id' | 'pin' | 'read' | 'branch' | 'edit' | 'unread' | 'delete';
type Menu = { anchor: HTMLButtonElement; x: number; y: number; reactions: boolean };

/** Reading is a local, explicit action. Never hand chat text to a network voice. */
function useReader(open: boolean) {
  const [voice, setVoice] = useState<SpeechSynthesisVoice>();
  const [reading, setReading] = useState(false);
  const current = useRef<SpeechSynthesisUtterance | null>(null);
  useEffect(() => {
    if (!open || !window.speechSynthesis || !window.SpeechSynthesisUtterance) return;
    const speech = window.speechSynthesis;
    const choose = () => {
      const local = speech.getVoices().filter((v) => v.localService);
      const language = navigator.language.split('-')[0];
      setVoice(
        local.find((v) => v.default) ??
          local.find((v) => v.lang.split('-')[0] === language) ??
          local[0],
      );
    };
    choose();
    speech.addEventListener('voiceschanged', choose);
    return () => speech.removeEventListener('voiceschanged', choose);
  }, [open]);
  useEffect(
    () => () => {
      if (current.current) {
        current.current = null;
        window.speechSynthesis.cancel();
      }
    },
    [],
  );
  const toggle = (text: string) => {
    if (!voice && !reading) return;
    window.speechSynthesis.cancel();
    if (reading) {
      current.current = null;
      setReading(false);
    } else if (voice) {
      const line = new SpeechSynthesisUtterance(text);
      line.voice = voice;
      line.lang = voice.lang;
      line.onend = line.onerror = () => {
        if (current.current !== line) return;
        current.current = null;
        setReading(false);
      };
      current.current = line;
      setReading(true);
      window.speechSynthesis.speak(line);
    }
  };
  return { available: voice || reading, reading, toggle };
}

export function MessageActions({
  message: m,
  part,
  act,
  onReply,
  onEdit,
  onDelete,
  onBranch,
  onUnread,
}: {
  message: TeamDelivery;
  part: string;
  act: (action: () => Promise<unknown>) => Promise<void>;
  onReply: (ref: ChatReference) => void;
  onEdit?: () => Promise<void>;
  onDelete?: () => void;
  onBranch?: (threadId: number) => void;
  onUnread?: (messageId: number) => void;
}) {
  const [menu, setMenu] = useState<Menu | null>(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const phone = usePhone();
  const reader = useReader(!!menu && !menu.reactions);
  const more = useRef<HTMLButtonElement>(null);
  const text = messageText(m, part);
  const pinPart: MessagePart | null = part === 'body' || part === 'answer' ? part : null;
  const pinned = pinPart && m.pinned?.includes(pinPart);
  const ref = { messageId: m.id, part: part === 'answer' ? (m.answerId ?? part) : part };
  const marked = m.reactions?.[ref.part];
  const what = part === 'body' ? 'message' : part === 'answer' ? 'answer' : 'update';
  const pinLabel = `${pinned ? 'Unpin' : 'Pin'} ${what}`;
  const show = (anchor: HTMLButtonElement, reactions: boolean) => {
    if (busy) return;
    const box = anchor.getBoundingClientRect();
    setMenu(menu?.anchor === anchor ? null : { x: box.left, y: box.bottom + 4, anchor, reactions });
  };
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 2000);
    return () => clearTimeout(timer);
  }, [notice]);
  if (!text.trim()) return null;
  const change = (action: () => Promise<unknown>) => {
    setBusy(true);
    void act(action).finally(() => setBusy(false));
  };
  const react = (next: Reaction) => {
    setMenu(null);
    change(() => teamApi.react(m.to.threadId, ref, next === marked ? null : next));
  };
  const pin = () => {
    if (pinPart) change(() => teamApi.setPin(m.to.agentId, m.id, pinPart, !pinned));
  };
  const actions = () => {
    const items: ContextMenuItem<Action>[] = [
      ...(phone
        ? [
            { command: 'reply' as const, label: 'Reply', icon: <ReplyIcon /> },
            {
              command: 'react' as const,
              label: 'React',
              icon: <SmileIcon />,
              end: <ChevronRightIcon />,
              stays: true,
            },
          ]
        : []),
      { command: 'copy', label: 'Copy message', icon: <CopyIcon /> },
      { command: 'id', label: 'Copy message ID', icon: <ChannelIcon /> },
    ];
    if (reader.available)
      items.push({
        command: 'read',
        label: reader.reading ? 'Stop reading' : 'Read aloud',
        icon: reader.reading ? <StopIcon /> : <SpeakerIcon />,
      });
    if (pinPart) items.push({ command: 'pin', label: pinLabel, icon: <PinIcon />, divider: true });
    if (onBranch)
      items.push({ command: 'branch', label: 'New thread from here', icon: <BranchIcon /> });
    if (onEdit)
      items.push({ command: 'edit', label: 'Edit in a new thread', icon: <PencilIcon /> });
    if (onUnread) items.push({ command: 'unread', label: 'Mark unread', icon: <BellIcon /> });
    if (onDelete)
      items.push({
        command: 'delete',
        label: 'Delete this message',
        icon: <TrashIcon />,
        divider: true,
        danger: true,
      });
    return items;
  };
  const pick = (action: Action) => {
    if (action === 'react') {
      setMenu(menu && { ...menu, reactions: true });
      return;
    }
    setMenu(null);
    switch (action) {
      case 'reply':
        onReply(ref);
        break;
      case 'copy':
      case 'id':
        void copyText(action === 'id' ? String(m.id) : text).then((ok) =>
          setNotice(ok ? 'Copied' : 'Could not copy'),
        );
        break;
      case 'pin':
        pin();
        break;
      case 'read':
        reader.toggle(text);
        break;
      case 'branch':
        change(async () => onBranch?.((await teamApi.branch(m.id)).id));
        break;
      case 'edit':
        if (onEdit) change(onEdit);
        break;
      case 'delete':
        onDelete?.();
        break;
      case 'unread':
        onUnread?.(m.id);
        break;
    }
  };
  return (
    <span className="message-actions">
      {pinned && (
        <button
          type="button"
          className="message-pin"
          aria-label={pinLabel}
          title={pinLabel}
          aria-pressed="true"
          disabled={busy}
          onClick={() => {
            more.current?.focus();
            pin();
          }}
        >
          <PinIcon size={17} />
        </button>
      )}
      {marked && (
        <button
          type="button"
          className="message-reaction"
          aria-label={`Remove reaction: ${labels[marked]}`}
          title={`Remove reaction: ${labels[marked]}`}
          disabled={busy}
          onClick={() => {
            more.current?.focus();
            react(marked);
          }}
        >
          <ReactionIcon which={marked} />
        </button>
      )}
      {reader.reading && (
        <button
          type="button"
          aria-label="Stop reading"
          title="Stop reading"
          onClick={() => reader.toggle(text)}
        >
          <StopIcon size={16} />
        </button>
      )}
      <span className={`message-choices${menu ? ' is-open' : ''}`}>
        <button
          type="button"
          aria-label="React"
          title="React"
          aria-haspopup="menu"
          aria-expanded={!!menu?.reactions}
          aria-disabled={busy || undefined}
          onClick={(e) => show(e.currentTarget, true)}
        >
          <SmileIcon size={16} />
        </button>
        <button type="button" aria-label="Reply" title="Reply" onClick={() => onReply(ref)}>
          <ReplyIcon size={16} />
        </button>
        <button
          type="button"
          ref={more}
          aria-label={`More actions for this ${what}`}
          title="More"
          aria-haspopup="menu"
          aria-expanded={!!menu && !menu.reactions}
          aria-disabled={busy || undefined}
          onClick={(e) => show(e.currentTarget, false)}
        >
          <MoreIcon size={17} />
        </button>
      </span>
      {notice && <span role="status">{notice}</span>}
      {menu &&
        (menu.reactions ? (
          <ContextMenu<Reaction>
            key="reactions"
            {...menu}
            label="Reactions"
            iconsOnly
            items={REACTIONS.map((r) => ({
              command: r,
              label: r === marked ? `Remove ${labels[r]}` : labels[r],
              icon: <ReactionIcon which={r} />,
              current: r === marked,
            }))}
            onPick={react}
            onClose={() => setMenu(null)}
          />
        ) : (
          <ContextMenu
            key="actions"
            {...menu}
            label="Message actions"
            items={actions()}
            onPick={pick}
            onClose={() => setMenu(null)}
          />
        ))}
    </span>
  );
}
