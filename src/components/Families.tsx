import { useMemo, useState } from 'react';
import { cloneRecord } from '../lib/clone';
import { mapUrl } from '../lib/geo';
import { newFamily, newMember } from '../lib/seed';
import { useStore } from '../lib/store';
import type { Attendance, Family } from '../lib/types';
import { Modal, LocateButton } from './ui';
import { Icon } from './Icons';

const STATUS_OPTIONS: { value: Attendance; label: string }[] = [
  { value: 'invited', label: 'Invited' },
  { value: 'going', label: 'Coming' },
  { value: 'maybe', label: 'Maybe' },
  { value: 'arrived', label: 'At venue' },
  { value: 'not_going', label: 'Not coming' },
];

export default function Families() {
  const { state, saveFamily, deleteFamily } = useStore();
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<Family | null>(null);
  const [error, setError] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return state.families;
    return state.families.filter((family) =>
      [
        family.name,
        family.area,
        family.address,
        family.phone,
        ...family.members.map((m) => `${m.name} ${m.phone ?? ''}`),
      ]
        .join(' ')
        .toLowerCase()
        .includes(q),
    );
  }, [query, state.families]);

  const save = () => {
    if (!editing) return;
    if (!editing.name.trim()) {
      setError('Give the household a name, e.g. “Adeyemi family”.');
      return;
    }
    if (!editing.members.some((m) => m.name.trim())) {
      setError('Add at least one person to the household.');
      return;
    }
    saveFamily({
      ...editing,
      name: editing.name.trim(),
      area: editing.area.trim(),
      members: editing.members
        .filter((m) => m.name.trim())
        .map((m) => ({ ...m, name: m.name.trim() })),
    });
    setEditing(null);
    setError('');
  };

  return (
    <div className="stack">
      <div className="toolbar">
        <div className="field search">
          <input
            className="input"
            placeholder="Search families, people, phone, unit/area…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label="Search families"
          />
        </div>
        <button
          className="btn primary"
          onClick={() => {
            setError('');
            setEditing(newFamily());
          }}
        >
          <Icon name="plus" width={15} height={15} /> Add family
        </button>
      </div>

      {filtered.length === 0 ? (
        <div className="card">
          <div className="empty">
            <h3>No families yet</h3>
            <p>Add each household once, with the phone number and address you would give a driver.</p>
            <button className="btn primary" onClick={() => setEditing(newFamily())}>
              Add the first family
            </button>
          </div>
        </div>
      ) : (
        <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))' }}>
          {filtered.map((family) => {
            const going = family.members.filter((m) => m.attendance === 'going').length;
            const arrived = family.members.filter((m) => m.attendance === 'arrived').length;
            const ready = family.members.filter((m) => m.homeState === 'ready').length;
            const pinned =
              typeof family.lat === 'number' && typeof family.lng === 'number'
                ? { lat: family.lat, lng: family.lng }
                : undefined;
            return (
              <div className="card" key={family.id}>
                <div className="card-head">
                  <div style={{ minWidth: 0 }}>
                    <h2 style={{ overflowWrap: 'anywhere' }}>{family.name}</h2>
                    <p className="card-sub">
                      {family.area || 'No unit/area'} · {family.members.length}{' '}
                      {family.members.length === 1 ? 'person' : 'people'}
                    </p>
                  </div>
                </div>
                <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div className="row" style={{ gap: 6 }}>
                    {going > 0 ? <span className="pill going">{going} coming</span> : null}
                    {arrived > 0 ? <span className="pill arrived">{arrived} at venue</span> : null}
                    {ready > 0 ? <span className="pill ready">{ready} ready</span> : null}
                    {family.ownTransport ? <span className="chip">Own transport</span> : null}
                  </div>

                  <div style={{ fontSize: 13, color: 'var(--ink-2)' }}>
                    <div style={{ overflowWrap: 'anywhere' }}>{family.address || 'No address'}</div>
                    {family.phone ? (
                      <a href={`tel:${family.phone.replace(/\s/g, '')}`} style={{ fontSize: 13 }}>
                        {family.phone}
                      </a>
                    ) : null}
                  </div>

                  <div className="row" style={{ gap: 6 }}>
                    {family.members.slice(0, 4).map((member) => (
                      <span key={member.id} className={`pill ${member.attendance}`}>
                        {member.name.split(' ')[0]}
                      </span>
                    ))}
                    {family.members.length > 4 ? (
                      <span className="pill muted">+{family.members.length - 4}</span>
                    ) : null}
                  </div>

                  {family.notes ? (
                    <p className="muted" style={{ fontSize: 12.5 }}>
                      {family.notes}
                    </p>
                  ) : null}

                  <div className="row">
                    <button
                      className="btn sm"
                      onClick={() => {
                        setError('');
                        setEditing(cloneRecord(family));
                      }}
                    >
                      Edit
                    </button>
                    {pinned ? (
                      <a
                        className="btn sm ghost"
                        href={mapUrl(pinned, family.name)}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Map
                      </a>
                    ) : (
                      <span className="hint">No pin</span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {editing ? (
        <Modal
          title={state.families.some((f) => f.id === editing.id) ? 'Edit family' : 'Add family'}
          subtitle="Everything a driver would need to find them"
          onClose={() => setEditing(null)}
          wide
          footer={
            <>
              {state.families.some((f) => f.id === editing.id) ? (
                <button
                  className="btn danger"
                  style={{ marginRight: 'auto' }}
                  onClick={() => {
                    if (confirm(`Remove ${editing.name || 'this family'} and everyone in it?`)) {
                      deleteFamily(editing.id);
                      setEditing(null);
                    }
                  }}
                >
                  Delete
                </button>
              ) : null}
              <button className="btn ghost" onClick={() => setEditing(null)}>
                Cancel
              </button>
              <button className="btn primary" onClick={save}>
                Save family
              </button>
            </>
          }
        >
          {error ? <div className="banner warn">{error}</div> : null}

          <div className="form-grid">
            <div className="field">
              <label htmlFor="family-name">Family name</label>
              <input
                id="family-name"
                className="input"
                value={editing.name}
                placeholder="Adeyemi family"
                onChange={(event) => setEditing({ ...editing, name: event.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="family-phone">Phone (WhatsApp)</label>
              <input
                id="family-phone"
                className="input"
                value={editing.phone}
                placeholder="+234 803 000 0000"
                inputMode="tel"
                onChange={(event) => setEditing({ ...editing, phone: event.target.value })}
              />
            </div>
            <div className="field span-2">
              <label htmlFor="family-address">Address</label>
              <input
                id="family-address"
                className="input"
                value={editing.address}
                placeholder="12 Bode Thomas Street, Surulere"
                onChange={(event) => setEditing({ ...editing, address: event.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="family-area">Unit / area</label>
              <input
                id="family-area"
                className="input"
                value={editing.area}
                placeholder="Unit 4, Surulere"
                onChange={(event) => setEditing({ ...editing, area: event.target.value })}
              />
              <span className="hint">Used to group neighbours who can share a car.</span>
            </div>
            <div className="field">
              <label>Pin (optional, improves grouping)</label>
              <div className="row" style={{ gap: 6 }}>
                <input
                  className="input"
                  style={{ width: 96 }}
                  placeholder="lat"
                  inputMode="decimal"
                  value={editing.lat ?? ''}
                  onChange={(event) =>
                    setEditing({
                      ...editing,
                      lat: event.target.value === '' ? undefined : Number(event.target.value),
                    })
                  }
                />
                <input
                  className="input"
                  style={{ width: 96 }}
                  placeholder="lng"
                  inputMode="decimal"
                  value={editing.lng ?? ''}
                  onChange={(event) =>
                    setEditing({
                      ...editing,
                      lng: event.target.value === '' ? undefined : Number(event.target.value),
                    })
                  }
                />
              </div>
              <LocateButton
                label="Pin my current spot"
                onLocate={(pos) => setEditing({ ...editing, lat: pos.lat, lng: pos.lng })}
              />
            </div>
            <div className="field span-2">
              <label htmlFor="family-notes">Notes for the coordinator</label>
              <textarea
                id="family-notes"
                className="textarea"
                style={{ minHeight: 62 }}
                value={editing.notes}
                placeholder="Needs a baby seat, prefers pick-up by 7:30am…"
                onChange={(event) => setEditing({ ...editing, notes: event.target.value })}
              />
            </div>
            <div className="field span-2">
              <label className="check">
                <input
                  type="checkbox"
                  checked={editing.ownTransport}
                  onChange={(event) =>
                    setEditing({ ...editing, ownTransport: event.target.checked })
                  }
                />
                They have their own transport — leave them out of shared rides
              </label>
            </div>
          </div>

          <div>
            <div className="row" style={{ justifyContent: 'space-between', marginBottom: 4 }}>
              <span className="field-label">People in this household</span>
              <button
                className="btn sm ghost"
                onClick={() =>
                  setEditing({ ...editing, members: [...editing.members, newMember()] })
                }
              >
                <Icon name="plus" width={14} height={14} /> Add person
              </button>
            </div>
            {editing.members.map((member, index) => (
              <div className="member-editor" key={member.id}>
                <input
                  className="input"
                  placeholder="Full name"
                  value={member.name}
                  aria-label="Person name"
                  onChange={(event) => {
                    const members = [...editing.members];
                    members[index] = { ...member, name: event.target.value };
                    setEditing({ ...editing, members });
                  }}
                />
                <input
                  className="input"
                  placeholder="Their phone (optional)"
                  inputMode="tel"
                  value={member.phone ?? ''}
                  aria-label="Person phone"
                  onChange={(event) => {
                    const members = [...editing.members];
                    members[index] = { ...member, phone: event.target.value };
                    setEditing({ ...editing, members });
                  }}
                />
                <select
                  className="select"
                  value={member.attendance}
                  aria-label="Attendance"
                  onChange={(event) => {
                    const members = [...editing.members];
                    members[index] = {
                      ...member,
                      attendance: event.target.value as Attendance,
                    };
                    setEditing({ ...editing, members });
                  }}
                >
                  {STATUS_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
                <button
                  className="btn ghost icon"
                  aria-label={`Remove ${member.name || 'person'}`}
                  onClick={() =>
                    setEditing({
                      ...editing,
                      members: editing.members.filter((m) => m.id !== member.id),
                    })
                  }
                >
                  <Icon name="trash" width={15} height={15} />
                </button>
              </div>
            ))}
            {editing.members.length === 0 ? (
              <p className="hint">No people yet — add at least one.</p>
            ) : null}
          </div>

          {editing.members.length > 1 ? (
            <p className="hint">
              Shared rides count people: this household takes {editing.members.filter((m) => m.attendance === 'going').length}{' '}
              seat(s) to the venue today.
            </p>
          ) : null}
        </Modal>
      ) : null}
    </div>
  );
}
