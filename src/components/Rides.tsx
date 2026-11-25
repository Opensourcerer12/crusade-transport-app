import { useMemo, useState } from 'react';
import { mapUrl, familyPos } from '../lib/geo';
import { planRides, rideSheet, type RideMode } from '../lib/rides';
import { useStore } from '../lib/store';
import type { Family, Member } from '../lib/types';
import { CopyButton, Empty, Segmented, Stat } from './ui';
import { Icon } from './Icons';

export default function Rides() {
  const { state, updateSettings, markEveryoneReady } = useStore();
  const [mode, setMode] = useState<RideMode>('inbound');

  const plan = useMemo(
    () => planRides(mode, state.families, state.settings, state.spots),
    [mode, state.families, state.settings, state.spots],
  );

  // People still at the venue who have not said they are ready, built with a
  // plain loop: Array#flatMap does not exist on Chromium 66 (EMUI 9).
  const pendingHome = useMemo(() => {
    const rows: { family: Family; member: Member }[] = [];
    if (mode !== 'home') return rows;
    for (const family of state.families) {
      for (const member of family.members) {
        if (member.attendance === 'arrived' && member.homeState === 'pending') {
          rows.push({ family, member });
        }
      }
    }
    return rows;
  }, [mode, state.families]);

  const excluded = state.families.filter((f) => f.ownTransport);
  const notReady = state.families.filter(
    (f) =>
      !f.ownTransport &&
      f.members.some((m) =>
        mode === 'inbound' ? m.attendance === 'invited' || m.attendance === 'maybe' : false,
      ),
  );

  return (
    <div className="stack">
      <div className="card">
        <div className="card-head">
          <div>
            <h2>Shared rides</h2>
            <p className="card-sub">
              Households in the same unit/area share a car, with a single place for the driver to stop.
            </p>
          </div>
          <span className="spacer" />
          <Segmented<RideMode>
            label="Ride direction"
            value={mode}
            onChange={setMode}
            options={[
              { value: 'inbound', label: 'To the venue' },
              { value: 'home', label: 'Going home' },
            ]}
          />
        </div>
        <div className="card-body">
          <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
            <Stat
              value={plan.peopleWaiting}
              label={mode === 'inbound' ? 'People to collect' : 'People to take home'}
              tone="accent"
            />
            <Stat value={plan.vehicles} label="Cars needed" tone="amber" />
            <Stat value={plan.seatsLeft} label="Empty seats" tone="muted" />
            <div className="stat">
              <span className="stat-label" style={{ marginBottom: 6 }}>
                Seats per car
              </span>
              <input
                className="input"
                style={{ width: 82 }}
                type="number"
                min={1}
                max={8}
                value={state.settings.seatsPerVehicle}
                aria-label="Seats per car"
                onChange={(event) =>
                  updateSettings({
                    seatsPerVehicle: Math.min(8, Math.max(1, Number(event.target.value) || 1)),
                  })
                }
              />
            </div>
          </div>

          <div className="row" style={{ marginTop: 14 }}>
            <CopyButton
              label="Copy run sheet"
              text={rideSheet(mode, plan, state.settings)}
            />
            {mode === 'home' ? (
              <button
                className="btn sm"
                onClick={() => {
                  if (confirm('Mark everyone at the venue as ready to go home?')) markEveryoneReady();
                }}
              >
                Everyone is ready to leave
              </button>
            ) : null}
            <span className="hint">
              {mode === 'inbound'
                ? 'Only people marked “Coming” are included — anyone already at the venue is skipped.'
                : 'Only people marked “Ready to go home” are included.'}
            </span>
          </div>
        </div>
      </div>

      {plan.groups.length === 0 ? (
        <div className="card">
          <Empty
            title={
              mode === 'inbound' ? 'Nobody is waiting for a pick-up' : 'Nobody is ready to go home'
            }
            body={
              mode === 'inbound'
                ? 'Mark people as “Coming” on the Who’s coming screen, then come back here.'
                : 'As people say they are ready — by WhatsApp or by tapping the pill on their name — they are grouped here automatically.'
            }
          />
        </div>
      ) : (
        <div className="card">
          <div className="card-head">
            <div>
              <h2>{mode === 'inbound' ? 'Pick-up rounds' : 'Going-home rounds'}</h2>
              <p className="card-sub">
                {plan.groups.length} {plan.groups.length === 1 ? 'car' : 'cars'} ·{' '}
                {state.settings.seatsPerVehicle} seats each
              </p>
            </div>
          </div>
          <div className="card-body">
            {plan.groups.map((group, index) => (
              <div className="ride" key={group.id}>
                <div className="ride-head">
                  <span className="pill going">Car {index + 1}</span>
                  <strong>{group.clusterLabel}</strong>
                  <span className="route">
                    {group.pickupLabel} <span className="arrow">→</span> {group.dropLabel}
                  </span>
                  <span className="seats">
                    {group.headcount}/{state.settings.seatsPerVehicle} seats
                  </span>
                </div>
                <div className="ride-body">
                  {group.families.map((family) => {
                    const riders = family.members.filter((m) =>
                      mode === 'inbound' ? m.attendance === 'going' : m.homeState === 'ready',
                    );
                    return (
                      <div className="rider" key={family.id}>
                        <span className="who">{family.name}</span>
                        <span className="addr">
                          {riders.map((m) => m.name).join(', ')} · {family.address || 'no address'}
                        </span>
                        {family.phone ? (
                          <a
                            href={`tel:${family.phone.replace(/\s/g, '')}`}
                            className="btn sm ghost"
                            style={{ marginLeft: 'auto' }}
                          >
                            <Icon name="phone" width={13} height={13} /> Call
                          </a>
                        ) : null}
                      </div>
                    );
                  })}
                  <div className="row" style={{ gap: 6, marginTop: 2 }}>
                    <a
                      className="btn sm"
                      href={mapUrl(
                        group.pickupPos,
                        mode === 'inbound' ? group.pickupLabel : state.settings.venueName,
                      )}
                      target="_blank"
                      rel="noreferrer"
                    >
                      <Icon name="route" width={14} height={14} />
                      {mode === 'inbound' ? 'Pick-up point' : 'Venue'}
                    </a>
                    <a
                      className="btn sm ghost"
                      href={mapUrl(
                        group.dropPos,
                        mode === 'inbound' ? state.settings.venueName : group.dropLabel,
                      )}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Drop-off
                    </a>
                    <CopyButton
                      label="Copy message for the driver"
                      text={`${mode === 'inbound' ? 'Pick-up' : 'Going home'}: ${
                        group.pickupLabel
                      }\nRiders: ${group.families
                        .map(
                          (f) =>
                            `${f.name} (${f.members
                              .filter((m) =>
                                mode === 'inbound'
                                  ? m.attendance === 'going'
                                  : m.homeState === 'ready',
                              )
                              .map((m) => m.name)
                              .join(', ')})`,
                        )
                        .join('; ')}\n${group.headcount} passengers`}
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="two-col">
        <div className="card">
          <div className="card-head">
            <div>
              <h2>Not in a shared ride</h2>
              <p className="card-sub">Households travelling on their own</p>
            </div>
          </div>
          <div className="card-body">
            {excluded.length === 0 ? (
              <p className="muted" style={{ fontSize: 13 }}>
                Every household is in a shared ride.
              </p>
            ) : (
              <div className="stack" style={{ gap: 8 }}>
                {excluded.map((family) => (
                  <div className="rider" key={family.id}>
                    <span className="who">{family.name}</span>
                    <span className="addr">{family.address || 'no address'}</span>
                    <span className="chip">Own transport</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <div>
              <h2>Still to confirm</h2>
              <p className="card-sub">{mode === 'inbound' ? 'No answer yet' : 'Not ready to leave'}</p>
            </div>
          </div>
          <div className="card-body">
            {mode === 'inbound' ? (
              notReady.length === 0 ? (
                <p className="muted" style={{ fontSize: 13 }}>
                  Everyone has answered.
                </p>
              ) : (
                <div className="stack" style={{ gap: 6 }}>
                  {notReady.map((family) => (
                    <div className="rider" key={family.id}>
                      <span className="who">{family.name}</span>
                      <span className="addr">
                        {family.members
                          .filter((m) => m.attendance === 'invited' || m.attendance === 'maybe')
                          .map((m) => m.name)
                          .join(', ')}
                      </span>
                    </div>
                  ))}
                </div>
              )
            ) : (
              <div className="stack" style={{ gap: 6 }}>
                {pendingHome.map(({ family, member }) => (
                    <div className="rider" key={`${family.id}-${member.id}`}>
                      <span className="who">{member.name}</span>
                      <span className="addr">{family.name}</span>
                      {familyPos(family) ? <span className="chip">Pinned</span> : null}
                    </div>
                  ))}
                {state.families.every((f) =>
                  f.members.every((m) => m.attendance !== 'arrived' || m.homeState !== 'pending'),
                ) ? (
                  <p className="muted" style={{ fontSize: 13 }}>
                    Everyone at the venue has gone home or is ready.
                  </p>
                ) : null}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
