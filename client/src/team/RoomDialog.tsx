import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { MAX_MEMBERS, type Room } from '../../../shared/rooms';
import type { TeamAgent } from '../../../shared/team';
import { Dropdown } from '../components/Dropdown';
import { ChannelIcon } from '../components/icons';
import { AgentAvatar } from './AgentAvatar';
import { teamApi } from './teamApi';

/** Makes or changes a channel. */
export function RoomDialog({
  projectId,
  room,
  agents,
  onClose,
  onSaved,
}: {
  projectId: number;
  room: Room | null;
  /** The project's bots. */
  agents: TeamAgent[];
  onClose: () => void;
  onSaved: (room: Room) => void;
}) {
  const [name, setName] = useState(room?.name ?? '');
  const [purpose, setPurpose] = useState(room?.purpose ?? '');
  const [members, setMembers] = useState<number[]>(
    () => room?.members.map((m) => m.agentId) ?? agents.slice(0, MAX_MEMBERS).map((a) => a.id),
  );
  const [chosen, setChosen] = useState<number | null>(room?.leadId ?? agents[0]?.id ?? null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const ids = useId();
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);
  const inside = agents.filter((a) => members.includes(a.id));
  const leadId = inside.some((a) => a.id === chosen) ? chosen! : (inside[0]?.id ?? 0);

  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      onSaved(
        await teamApi.saveRoom(projectId, room?.id ?? null, { name, purpose, members, leadId }),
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
      className="confirm-dialog team-dialog"
      aria-labelledby={`${ids}-title`}
      onClose={onClose}
    >
      <form onSubmit={save}>
        <div className="dialog-body">
          <h2 id={`${ids}-title`}>
            <ChannelIcon size={16} className="team-head-icon" />
            <span>{room ? `Edit ${room.name}` : 'New channel'}</span>
          </h2>
          <p>One conversation with several bots. They all read what is said in it.</p>
          <div className="field">
            <label htmlFor={`${ids}-name`}>Name</label>
            <input
              id={`${ids}-name`}
              className="input"
              required
              maxLength={60}
              placeholder="Launch"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <fieldset className="field room-members">
            <legend>Bots in it</legend>
            {agents.map((a) => (
              <label key={a.id}>
                <input
                  type="checkbox"
                  checked={members.includes(a.id)}
                  disabled={!members.includes(a.id) && members.length >= MAX_MEMBERS}
                  onChange={(e) =>
                    setMembers(
                      e.target.checked ? [...members, a.id] : members.filter((id) => id !== a.id),
                    )
                  }
                />
                <AgentAvatar id={a.id} size={24} />
                <span>
                  {a.name}
                  {a.title && <small className="muted"> {a.title}</small>}
                </span>
              </label>
            ))}
          </fieldset>
          <div className="field">
            <label>Lead: splits the work and sums up for you</label>
            <Dropdown
              label="Lead"
              value={leadId}
              options={inside.map((a) => ({ value: a.id, label: a.name }))}
              onChange={setChosen}
            />
          </div>
          <div className="field">
            <label htmlFor={`${ids}-purpose`}>What is it for? (optional)</label>
            <textarea
              id={`${ids}-purpose`}
              className="textarea"
              rows={2}
              maxLength={2000}
              placeholder="Get the new shop page ready for Friday."
              value={purpose}
              onChange={(e) => setPurpose(e.target.value)}
            />
          </div>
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
          <button type="submit" className="btn btn-primary" disabled={saving || members.length < 2}>
            {room ? 'Save' : 'Create channel'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
