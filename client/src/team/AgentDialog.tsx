import { useEffect, useId, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  BOT_COLORS,
  CREW_AVATAR_COUNT,
  type BotDraft,
  type TeamAgent,
  type TeamAgentInput,
  type TeamThread,
} from '../../../shared/team';
import { BOT_LISTINGS } from '../../../shared/marketplace';
import { Dropdown } from '../components/Dropdown';
import {
  CheckIcon,
  ChevronRightIcon,
  CloseIcon,
  ImageIcon,
  PlusIcon,
  RefreshIcon,
  RobotIcon,
  TrashIcon,
} from '../components/icons';
import { ModelFields } from '../components/ModelFields';
import {
  accentForPortrait,
  AgentAvatar,
  PORTRAITS,
  portraitForAccent,
  portraitIndex,
} from './AgentAvatar';
import { OwnRules } from './BotRules';
import { teamApi } from './teamApi';
import { useProjectNames } from './useProjectNames';
import './team-forms.css';

const AVATAR_SIZE = 192;
const MAX_AVATAR_BYTES = 200_000;
const COLOR_NAMES = [
  'Red',
  'Orange',
  'Amber',
  'Green',
  'Teal',
  'Sky',
  'Blue',
  'Indigo',
  'Violet',
  'Magenta',
  'Pink',
  'Slate',
];

/** Keep the picture shown by New bot when the server assigns the bot its ID. */
function nextPortrait(team: TeamAgent[], projectId: number) {
  const bots = team.filter((a) => a.projectId === projectId && !a.avatarImage);
  const taken = new Set(bots.map((a) => a.avatar ?? portraitIndex(a.id)));
  const free = PORTRAITS.findIndex((_, index) => !taken.has(index));
  return free < 0 ? portraitIndex(bots.length) : free;
}

/** Square-crops and scales an uploaded image into a compact data URL. */
async function readAvatarFile(file: File): Promise<string> {
  if (!/^image\/(?:png|jpeg|gif|webp)$/.test(file.type)) {
    throw new Error('Choose a PNG, JPEG, GIF or WebP image.');
  }
  const raw = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Could not read that image.'));
    reader.readAsDataURL(file);
  });
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Could not decode that image.'));
    el.src = raw;
  });
  // Preserve animation only after verifying the browser can display the file.
  if (file.type === 'image/gif' && raw.length <= MAX_AVATAR_BYTES) return raw;
  const canvas = document.createElement('canvas');
  canvas.width = AVATAR_SIZE;
  canvas.height = AVATAR_SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not resize that image.');
  const side = Math.min(img.width, img.height);
  const sx = Math.floor((img.width - side) / 2);
  const sy = Math.floor((img.height - side) / 2);
  ctx.drawImage(img, sx, sy, side, side, 0, 0, AVATAR_SIZE, AVATAR_SIZE);
  const webp = canvas.toDataURL('image/webp', 0.86);
  const out = webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/png');
  if (out.length > 290_000) throw new Error('That image is too large. Choose a smaller one.');
  return out;
}

/** `does` is for the owner; the agent reads its instructions. */
export const STARTERS = [
  ['Atlas', 'plans the work and keeps you posted'],
  ['Forge', 'writes the code'],
  ['Iris', 'checks it before it is called done'],
].map(([name, does]) => {
  const { title, instructions } = BOT_LISTINGS.find((b) => b.name === name)!;
  return { name: name!, does: does!, title, instructions };
});

export const blank: TeamAgentInput = {
  name: '',
  title: '',
  instructions: '',
  targets: [{ providerId: 'claude', model: null, reasoningEffort: null, accountId: null }],
  switchAtPercent: null,
  rules: null,
};

/** Creates or edits an agent. */
export function AgentDialog({
  projectId: startIn,
  chooseProject,
  agent,
  initial,
  readsOnly = false,
  suggestedBy,
  team,
  onClose,
  onSaved,
}: {
  projectId: number;
  /** Shows which project a new bot is for, and lets the owner change it. */
  chooseProject?: boolean;
  agent: TeamAgent | null;
  /** What a new bot starts with, for the owner to change. */
  initial?: Partial<TeamAgentInput>;
  /** A new bot that begins with the rules of its project, except that it changes no files. */
  readsOnly?: boolean;
  /** The bot that suggested this form. */
  suggestedBy?: string;
  /** The bots known here, to choose whom this one may talk to. */
  team: TeamAgent[];
  onClose: () => void;
  onSaved: (agent: TeamAgent) => void;
}) {
  const [projectId, setProjectId] = useState(startIn);
  const [draft, setDraft] = useState<TeamAgentInput>(() =>
    agent
      ? {
          name: initial?.name ?? agent.name,
          title: initial?.title ?? agent.title,
          instructions: initial?.instructions ?? agent.instructions,
          avatar: agent.avatar ?? null,
          avatarImage: agent.avatarImage ?? null,
          color: agent.color ?? null,
          targets: agent.targets,
          inheritModels: !!agent.inheritModels,
          switchAtPercent: agent.switchAtPercent,
          rules: agent.rules,
        }
      : { ...blank, inheritModels: !initial?.targets, ...initial },
  );
  const portrait =
    draft.avatar ?? (agent ? portraitIndex(agent.id) : nextPortrait(team, projectId));
  const colorName = COLOR_NAMES[BOT_COLORS.findIndex((hex) => hex === draft.color)];
  const [showLook, setShowLook] = useState(false);
  const [readingImage, setReadingImage] = useState(false);
  const [imageError, setImageError] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const onPickImage = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setReadingImage(true);
    setImageError('');
    try {
      const dataUrl = await readAvatarFile(file);
      set({ avatarImage: dataUrl });
    } catch (err) {
      setImageError((err as Error).message);
    } finally {
      setReadingImage(false);
    }
  };
  const projects = useProjectNames(!!chooseProject);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const ids = useId();
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);
  const set = (patch: Partial<TeamAgentInput>) => setDraft((d) => ({ ...d, ...patch }));
  /** The project whose rules it has now. Without them it would get more rights than the listing says. */
  const [ruledBy, setRuledBy] = useState<number | null>(null);
  const waits = readsOnly && ruledBy !== projectId;
  useEffect(() => {
    if (!readsOnly) return;
    let active = true;
    teamApi.rules(projectId).then(
      (rules) => {
        if (!active) return;
        setDraft((d) => ({ ...d, rules: { ...rules, work: 'read' } }));
        setRuledBy(projectId);
      },
      (e: Error) => active && setError(e.message),
    );
    return () => {
      active = false;
    };
  }, [readsOnly, projectId]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (readingImage) return;
    setSaving(true);
    setError('');
    try {
      onSaved(
        agent
          ? await teamApi.updateAgent(agent.id, draft)
          : await teamApi.createAgent(projectId, { ...draft, avatar: portrait }),
      );
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="confirm-dialog team-dialog is-bot-drawer"
      aria-labelledby={`${ids}-title`}
      onClick={(e) => {
        if (e.target === dialog.current) dialog.current?.close();
      }}
      onClose={onClose}
    >
      <form onSubmit={save}>
        <header className="bot-drawer-head">
          <h2 id={`${ids}-title`}>
            <RobotIcon size={16} className="team-head-icon" />
            <span className="truncate">{agent ? `Edit ${agent.name}` : 'New bot'}</span>
          </h2>
          <button
            type="button"
            className="icon-round"
            aria-label="Close"
            onClick={() => dialog.current?.close()}
          >
            <CloseIcon size={16} />
          </button>
        </header>
        <div className="dialog-body">
          <div className="bot-appearance">
            <button
              type="button"
              className="bot-appearance-trigger"
              aria-expanded={showLook}
              aria-label={showLook ? 'Done' : 'Customize avatar and color'}
              aria-describedby={`${ids}-picture`}
              onClick={() => setShowLook((v) => !v)}
            >
              <AgentAvatar
                id={agent?.id ?? 0}
                size={64}
                avatar={portrait}
                image={draft.avatarImage}
                color={draft.color}
              />
              <span className="bot-appearance-summary">
                <strong>Appearance</strong>
                <span className="muted" id={`${ids}-picture`}>
                  {readingImage
                    ? 'Reading image…'
                    : draft.avatarImage
                      ? 'Custom image'
                      : PORTRAITS[portrait]}
                  {draft.color && ` · ${colorName ?? draft.color}`}
                </span>
              </span>
              <span className="btn btn-sm">{showLook ? 'Done' : 'Customize'}</span>
            </button>
            {showLook && (
              <div className="bot-appearance-panel" role="region" aria-label="Bot appearance">
                <div className="bot-appearance-section">
                  <div className="bot-appearance-row">
                    <strong>Portrait</strong>
                    <div className="bot-appearance-actions">
                      <input
                        ref={fileInput}
                        type="file"
                        accept="image/png,image/jpeg,image/gif,image/webp"
                        hidden
                        onChange={(e) => void onPickImage(e)}
                      />
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={readingImage}
                        onClick={() => fileInput.current?.click()}
                      >
                        <ImageIcon size={14} /> {draft.avatarImage ? 'Replace' : 'Upload'}
                      </button>
                      {draft.avatarImage && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={readingImage}
                          onClick={() => {
                            setImageError('');
                            set({ avatarImage: null });
                          }}
                        >
                          <TrashIcon size={14} /> Remove
                        </button>
                      )}
                      {!draft.avatarImage && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={readingImage}
                          onClick={() => {
                            setImageError('');
                            const next = portraitIndex(
                              portrait + 1 + Math.floor(Math.random() * (CREW_AVATAR_COUNT - 1)),
                            );
                            set({ avatar: next, color: accentForPortrait(next) });
                          }}
                        >
                          <RefreshIcon size={13} /> Random
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="bot-avatar-grid" role="group" aria-label="Crew portraits">
                    {PORTRAITS.map((name, idx) => {
                      const selected = !draft.avatarImage && portrait === idx;
                      return (
                        <button
                          key={name}
                          type="button"
                          className="bot-avatar-pick"
                          aria-label={name}
                          title={name}
                          aria-pressed={selected}
                          disabled={readingImage}
                          onClick={() => {
                            setImageError('');
                            set({ avatar: idx, avatarImage: null, color: accentForPortrait(idx) });
                          }}
                        >
                          <AgentAvatar id={idx} size={56} />
                          {selected && (
                            <span className="bot-avatar-check">
                              <CheckIcon size={12} />
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className="bot-appearance-section">
                  <strong>Accent color</strong>
                  <div className="bot-color-grid" role="group" aria-label="Accent color">
                    <button
                      type="button"
                      className="bot-color-swatch is-auto"
                      aria-label="Default color"
                      aria-pressed={!draft.color}
                      title="Default"
                      onClick={() => set({ color: null })}
                    >
                      <span />
                    </button>
                    {BOT_COLORS.map((hex, index) => (
                      <button
                        key={hex}
                        type="button"
                        className="bot-color-swatch"
                        aria-label={COLOR_NAMES[index]}
                        aria-pressed={draft.color === hex}
                        title={COLOR_NAMES[index]}
                        onClick={() => {
                          const match = portraitForAccent(hex);
                          set({
                            color: hex,
                            ...(match >= 0 ? { avatar: match, avatarImage: null } : {}),
                          });
                        }}
                      >
                        <span style={{ background: hex }} />
                      </button>
                    ))}
                    <label className="bot-color-swatch is-custom" title="Custom color">
                      {draft.color && !colorName ? (
                        <span className="is-selected" style={{ background: draft.color }} />
                      ) : (
                        <span>
                          <PlusIcon size={14} />
                        </span>
                      )}
                      <input
                        type="color"
                        aria-label="Custom color"
                        value={draft.color ?? BOT_COLORS[6]}
                        onChange={(e) => set({ color: e.target.value.toLowerCase() })}
                      />
                    </label>
                  </div>
                </div>
              </div>
            )}
            {imageError && (
              <div className="error-banner" role="alert">
                {imageError}
              </div>
            )}
          </div>
          {suggestedBy && (
            <div className="team-notice is-inline">
              {agent
                ? `${suggestedBy} suggested these changes to itself. Nothing changes until you press Save, and its permissions stay as shown below.`
                : `${suggestedBy} suggested this bot. Read its instructions and permissions before you create it.`}
            </div>
          )}
          {projects && projects.length > 1 && (
            <div className="field">
              <label>Project</label>
              <Dropdown
                label="Project"
                value={projectId}
                options={projects.map((p) => ({ value: p.id, label: p.name }))}
                onChange={(id) => {
                  setProjectId(id);
                  // Rules name bots of the project they were made in.
                  set({ rules: null });
                }}
              />
            </div>
          )}
          <div className="field">
            <label htmlFor={`${ids}-name`}>Name</label>
            <input
              id={`${ids}-name`}
              className="input"
              required
              maxLength={40}
              placeholder="Forge"
              value={draft.name}
              onChange={(e) => set({ name: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor={`${ids}-about`}>What should it do?</label>
            <textarea
              id={`${ids}-about`}
              className="textarea"
              rows={3}
              maxLength={8000}
              placeholder="Build the features I ask for, and test them before saying they are done."
              value={draft.instructions}
              onChange={(e) => set({ instructions: e.target.value })}
            />
          </div>
          <ModelFields
            kind="bot"
            projectId={projectId}
            plan={draft}
            following={!!draft.inheritModels}
            onChange={({ targets, switchAtPercent }, inheritModels) =>
              set({ targets, switchAtPercent, inheritModels })
            }
          />
          <details className="team-more">
            <summary>
              <ChevronRightIcon size={14} className="team-more-chevron" />
              <span>Role</span>
              {draft.title.trim() && <span className="team-more-meta">{draft.title.trim()}</span>}
            </summary>
            <div className="team-more-body">
              <div className="field">
                <label htmlFor={`${ids}-role`}>Role, shown next to its name</label>
                <input
                  id={`${ids}-role`}
                  className="input"
                  maxLength={40}
                  placeholder="Reviewer"
                  value={draft.title}
                  onChange={(e) => set({ title: e.target.value })}
                />
              </div>
            </div>
          </details>
          <OwnRules
            projectId={projectId}
            browserOverride={agent?.browserOverride}
            others={team.filter((a) => a.projectId === projectId && a.id !== agent?.id)}
            rules={draft.rules}
            onChange={(rules) => set({ rules })}
          />
          {agent && (
            <p>Changes start with your next message. Work in progress is not interrupted.</p>
          )}
          {error && (
            <div className="error-banner" role="alert">
              {error}
            </div>
          )}
        </div>
        <div className="dialog-footer">
          <button type="button" className="btn" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={saving || waits || readingImage}
          >
            {agent ? 'Save' : 'Create bot'}
          </button>
        </div>
      </form>
    </dialog>
  );
}

/** A new bot or self-change suggested by a bot, waiting to be reviewed in the ordinary form. */
export function BotDraftCard({
  thread,
  agent,
  agents,
  act,
}: {
  thread: TeamThread;
  agent: TeamAgent;
  agents: TeamAgent[];
  act: (action: () => Promise<unknown>) => Promise<void>;
}) {
  const [draft, setDraft] = useState<BotDraft | null>(null);
  const summary = thread.botDraft ?? (draft ? { kind: draft.kind, name: draft.name } : null);
  if (!summary) return null;
  const drop = () => act(() => teamApi.dropBotDraft(thread.id));
  return (
    <div className="skill-draft">
      <span>
        {summary.kind === 'new' ? (
          <>
            {agent.name} suggested a new bot: <strong>{summary.name}</strong>
          </>
        ) : (
          `${agent.name} suggested changes to itself`
        )}
      </span>
      <button
        type="button"
        className="btn btn-sm btn-primary"
        onClick={() => void act(async () => setDraft(await teamApi.botDraft(thread.id)))}
      >
        Review
      </button>
      <button type="button" className="btn btn-sm" onClick={() => void drop()}>
        Dismiss
      </button>
      {draft && (
        <AgentDialog
          projectId={agent.projectId}
          agent={draft.kind === 'edit' ? agent : null}
          initial={{ name: draft.name, title: draft.title, instructions: draft.instructions }}
          readsOnly={draft.kind === 'new' && draft.readsOnly}
          suggestedBy={agent.name}
          team={agents}
          onClose={() => setDraft(null)}
          onSaved={() => void drop()}
        />
      )}
    </div>
  );
}
