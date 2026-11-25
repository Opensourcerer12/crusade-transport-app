import { useMemo, useState } from 'react';
import {
  clusterFamilies,
  mapUrl,
  spotPos,
  suggestMeeting,
  type Cluster,
  type LatLng,
} from '../lib/geo';
import { cloneRecord } from '../lib/clone';
import { newSpot } from '../lib/seed';
import { useStore } from '../lib/store';
import type { MeetingSpot } from '../lib/types';
import { CopyButton, Empty, LocateButton, Modal } from './ui';
import { Icon } from './Icons';

export default function Meetups() {
  const { state, updateSettings } = useStore();
  const [editingSpot, setEditingSpot] = useState<MeetingSpot | null>(null);

  const clusters = useMemo(
    () => clusterFamilies(state.families, state.settings.clusterRadiusKm),
    [state.families, state.settings.clusterRadiusKm],
  );

  const venue: LatLng | undefined =
    typeof state.settings.venueLat === 'number' && typeof state.settings.venueLng === 'number'
      ? { lat: state.settings.venueLat, lng: state.settings.venueLng }
      : undefined;

  const pinnedClusters = clusters.filter((c) => c.pos);

  return (
    <div className="stack">
      <div className="banner">
        <Icon name="pin" width={17} height={17} style={{ flex: 'none', marginTop: 1 }} />
        <div>
          Households that are close together are grouped, and the app suggests one place they can all
          walk to where a driver can stop. Add your own landmarks — a mall gate, a bus stop, a
          filling station — and they are used automatically when they are near the group.
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <div>
            <h2>Grouping rules</h2>
            <p className="card-sub">Applies to pick-ups and to the ride home</p>
          </div>
        </div>
        <div className="card-body">
          <div className="form-grid">
            <div className="field">
              <label htmlFor="radius">Group households within (km)</label>
              <input
                id="radius"
                className="input"
                type="number"
                min={0.2}
                step={0.2}
                value={state.settings.clusterRadiusKm}
                onChange={(event) =>
                  updateSettings({
                    clusterRadiusKm: Math.max(0.2, Number(event.target.value) || 0.2),
                  })
                }
              />
              <span className="hint">A car will detour this far to collect another household.</span>
            </div>
            <div className="field">
              <label htmlFor="snap">Use a saved landmark within (km)</label>
              <input
                id="snap"
                className="input"
                type="number"
                min={0.1}
                step={0.1}
                value={state.settings.snapRadiusKm}
                onChange={(event) =>
                  updateSettings({
                    snapRadiusKm: Math.max(0.1, Number(event.target.value) || 0.1),
                  })
                }
              />
              <span className="hint">Closer landmarks win over the exact middle of a group.</span>
            </div>
          </div>
        </div>
      </div>

      {pinnedClusters.length ? (
        <div className="map-card">
          <ClusterMap venue={venue} clusters={pinnedClusters} />
          <div className="map-legend">
            <span>
              <span className="legend-dot" style={{ background: '#0f5c47' }} /> Suggested meet-up
              point
            </span>
            {venue ? (
              <span>
                <span className="legend-dot" style={{ background: '#a33228' }} /> Venue
              </span>
            ) : null}
            <span className="muted">Approximate layout — open Maps for directions</span>
          </div>
        </div>
      ) : null}

      <div className="card">
        <div className="card-head">
          <div>
            <h2>Suggested meeting points</h2>
            <p className="card-sub">
              {clusters.length} {clusters.length === 1 ? 'group' : 'groups'} from{' '}
              {state.families.length} households
            </p>
          </div>
        </div>
        <div className="card-body">
          {clusters.length === 0 ? (
            <Empty
              title="No households to group"
              body="Add families with a unit/area or a pin and they will appear here."
            />
          ) : (
            <div className="stack" style={{ gap: 10 }}>
              {clusters.map((cluster) => {
                const suggestion = suggestMeeting(cluster, state.spots, state.settings.snapRadiusKm);
                const people = cluster.families.reduce(
                  (sum, f) => sum + f.members.filter((m) => m.attendance !== 'not_going').length,
                  0,
                );
                return (
                  <div className="ride" key={cluster.key}>
                    <div className="ride-head">
                      <strong>{cluster.label}</strong>
                      <span className="chip">{cluster.families.length} households</span>
                      <span className="chip">{people} people</span>
                      {cluster.kind !== 'geo' ? (
                        <span className="pill muted">
                          {cluster.kind === 'unknown' ? 'Needs a pin' : 'Grouped by unit/area only'}
                        </span>
                      ) : null}
                    </div>
                    <div className="ride-body">
                      <div className="row" style={{ gap: 8 }}>
                        <span className="pill going">Meet at</span>
                        <strong style={{ fontSize: 13.5 }}>{suggestion.label}</strong>
                        <span className="hint">{suggestion.detail}</span>
                      </div>
                      <div className="row" style={{ gap: 6 }}>
                        <a
                          className="btn sm"
                          href={mapUrl(suggestion.pos ?? venue, suggestion.label)}
                          target="_blank"
                          rel="noreferrer"
                        >
                          Open in Maps
                        </a>
                        <CopyButton
                          label="Copy meet-up note"
                          text={`${cluster.label} — meet at ${suggestion.label} (${suggestion.detail}). Households: ${cluster.families
                            .map((f) => f.name)
                            .join(', ')}.`}
                        />
                      </div>
                      <div className="divider" />
                      {cluster.families.map((family) => (
                        <div className="rider" key={family.id}>
                          <span className="who">{family.name}</span>
                          <span className="addr">{family.address || 'No address'}</span>
                          <span className="seats">{family.area || '—'}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <div>
            <h2>Saved meet-up landmarks</h2>
            <p className="card-sub">
              {state.spots.length} saved · drivers are sent here instead of a random street corner
            </p>
          </div>
          <span className="spacer" />
          <button className="btn sm" onClick={() => setEditingSpot(newSpot())}>
            <Icon name="plus" width={14} height={14} /> Add landmark
          </button>
        </div>
        <div className="card-body">
          {state.spots.length === 0 ? (
            <Empty
              title="No landmarks saved"
              body="Add a mall gate, bus stop or filling station with a pin — the app will snap groups to it."
            />
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Landmark</th>
                    <th className="hide-sm">Unit / area</th>
                    <th className="hide-sm">Pin</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {state.spots.map((spot) => {
                    const pos = spotPos(spot);
                    return (
                      <tr key={spot.id}>
                        <td>
                          <div className="cell-person">
                            <strong>{spot.name}</strong>
                            {spot.notes ? <span className="cell-sub">{spot.notes}</span> : null}
                          </div>
                        </td>
                        <td className="hide-sm">{spot.area || '—'}</td>
                        <td className="hide-sm num">
                          {pos ? `${pos.lat.toFixed(3)}, ${pos.lng.toFixed(3)}` : 'No pin'}
                        </td>
                        <td>
                          <div className="row" style={{ gap: 4, justifyContent: 'flex-end' }}>
                            {pos ? (
                              <a
                                className="btn sm ghost"
                                href={mapUrl(pos, spot.name)}
                                target="_blank"
                                rel="noreferrer"
                              >
                                Map
                              </a>
                            ) : null}
                            <button
                              className="btn sm ghost"
                              onClick={() => setEditingSpot(cloneRecord(spot))}
                            >
                              Edit
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {editingSpot ? (
        <SpotEditor spot={editingSpot} onClose={() => setEditingSpot(null)} />
      ) : null}
    </div>
  );
}

function SpotEditor({ spot, onClose }: { spot: MeetingSpot; onClose: () => void }) {
  const { state, saveSpot, deleteSpot } = useStore();
  const [draft, setDraft] = useState<MeetingSpot>(spot);
  const exists = state.spots.some((s) => s.id === spot.id);

  const save = () => {
    if (!draft.name.trim()) return;
    saveSpot({ ...draft, name: draft.name.trim(), area: draft.area.trim() });
    onClose();
  };

  return (
    <Modal
      title={exists ? 'Edit landmark' : 'Add meet-up landmark'}
      subtitle="A safe, easy place for a driver to stop"
      onClose={onClose}
      footer={
        <>
          {exists ? (
            <button
              className="btn danger"
              style={{ marginRight: 'auto' }}
              onClick={() => {
                if (confirm(`Remove ${spot.name}?`)) {
                  deleteSpot(spot.id);
                  onClose();
                }
              }}
            >
              Delete
            </button>
          ) : null}
          <button className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" onClick={save} disabled={!draft.name.trim()}>
            Save landmark
          </button>
        </>
      }
    >
      <div className="form-grid">
        <div className="field span-2">
          <label htmlFor="spot-name">Name</label>
          <input
            id="spot-name"
            className="input"
            placeholder="Ikeja City Mall — front gate"
            value={draft.name}
            onChange={(event) => setDraft({ ...draft, name: event.target.value })}
          />
        </div>
        <div className="field">
          <label htmlFor="spot-area">Unit / area it serves</label>
          <input
            id="spot-area"
            className="input"
            placeholder="Ikeja"
            value={draft.area}
            onChange={(event) => setDraft({ ...draft, area: event.target.value })}
          />
          <span className="hint">Used when a household has no pin.</span>
        </div>
        <div className="field">
          <label>Pin</label>
          <div className="row" style={{ gap: 6 }}>
            <input
              className="input"
              style={{ width: 96 }}
              placeholder="lat"
              inputMode="decimal"
              value={draft.lat ?? ''}
              onChange={(event) =>
                setDraft({
                  ...draft,
                  lat: event.target.value === '' ? undefined : Number(event.target.value),
                })
              }
            />
            <input
              className="input"
              style={{ width: 96 }}
              placeholder="lng"
              inputMode="decimal"
              value={draft.lng ?? ''}
              onChange={(event) =>
                setDraft({
                  ...draft,
                  lng: event.target.value === '' ? undefined : Number(event.target.value),
                })
              }
            />
          </div>
          <LocateButton
            label="Stand here and pin it"
            onLocate={(pos) => setDraft({ ...draft, lat: pos.lat, lng: pos.lng })}
          />
        </div>
        <div className="field span-2">
          <label htmlFor="spot-notes">Note</label>
          <input
            id="spot-notes"
            className="input"
            placeholder="Lit at night, wide drop-off bay"
            value={draft.notes}
            onChange={(event) => setDraft({ ...draft, notes: event.target.value })}
          />
        </div>
      </div>
    </Modal>
  );
}

function ClusterMap({
  venue,
  clusters,
}: {
  venue?: LatLng;
  clusters: Cluster[];
}) {
  const points = [
    ...clusters.filter((c) => c.pos).map((c) => c.pos!),
    ...(venue ? [venue] : []),
  ];
  if (points.length === 0) return null;

  const lats = points.map((p) => p.lat);
  const lngs = points.map((p) => p.lng);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);
  const spanLat = Math.max(maxLat - minLat, 0.01);
  const spanLng = Math.max(maxLng - minLng, 0.01);

  const toXY = (p: LatLng) => ({
    x: 9 + ((p.lng - minLng) / spanLng) * 82,
    y: 14 + ((maxLat - p.lat) / spanLat) * 68,
  });

  return (
    <div className="sketch" role="img" aria-label="Sketch map of meet-up groups and the venue">
      {clusters.map((cluster, index) => {
        if (!cluster.pos) return null;
        const { x, y } = toXY(cluster.pos);
        const size = 12 + Math.min(cluster.families.length, 6) * 2.5;
        return (
          <div
            key={cluster.key}
            className={index % 2 === 0 ? 'sketch-dot' : 'sketch-dot alt'}
            style={{ left: `${x}%`, top: `${y}%` }}
          >
            <span className="dot" style={{ width: size, height: size }} />
            <span className="lbl">{cluster.label}</span>
          </div>
        );
      })}
      {venue ? (
        <div
          className="sketch-dot venue alt"
          style={{ left: `${toXY(venue).x}%`, top: `${toXY(venue).y}%` }}
        >
          <span className="dot" />
          <span className="lbl">Venue</span>
        </div>
      ) : null}
    </div>
  );
}
