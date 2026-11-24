import { familyPos, mapUrl, clusterFamilies } from '../lib/geo';
import { planRides } from '../lib/rides';
import { countsOf, useStore } from '../lib/store';
import type { TabId } from '../lib/types';
import { Stat } from './ui';

export default function Dashboard({ onNavigate }: { onNavigate: (tab: TabId) => void }) {
  const { state } = useStore();
  const counts = countsOf(state);
  const inbound = planRides('inbound', state.families, state.settings, state.spots);
  const home = planRides('home', state.families, state.settings, state.spots);

  const noArea = state.families.filter((f) => !familyPos(f) && !f.area.trim());
  const sitePos =
    typeof state.settings.venueLat === 'number' && typeof state.settings.venueLng === 'number'
      ? { lat: state.settings.venueLat, lng: state.settings.venueLng }
      : undefined;

  const steps = [
    {
      label: 'Set the venue and pin it on the map',
      done: Boolean(state.settings.venueName) && Boolean(sitePos),
      tab: 'settings' as TabId,
      action: 'Open settings',
    },
    {
      label:
        noArea.length > 0
          ? `${noArea.length} ${noArea.length === 1 ? 'family has' : 'families have'} no unit/area or pin`
          : 'Every family has a unit/area or a pin',
      done: noArea.length === 0,
      tab: 'families' as TabId,
      action: 'Fix addresses',
    },
    {
      label:
        counts.pendingAnswers > 0
          ? `${counts.pendingAnswers} ${counts.pendingAnswers === 1 ? 'person has' : 'people have'} not confirmed`
          : 'Everyone has answered',
      done: counts.pendingAnswers === 0,
      tab: 'coming' as TabId,
      action: 'Chase replies',
    },
    {
      label:
        inbound.vehicles > 0
          ? `Pick-up plan ready: ${inbound.vehicles} ${inbound.vehicles === 1 ? 'car' : 'cars'} for ${inbound.peopleWaiting} people`
          : 'No pick-ups planned yet',
      done: inbound.vehicles > 0,
      tab: 'rides' as TabId,
      action: 'See rides',
    },
  ];

  const groupsWithPins = clusterFamilies(
    state.families.filter((f) => familyPos(f)),
    state.settings.clusterRadiusKm,
  );

  return (
    <div className="stack">
      <div className="grid four">
        <Stat value={counts.families} label="Families" hint={`${counts.people} people in total`} />
        <Stat
          value={counts.going}
          label="Coming, not yet picked up"
          tone="accent"
          hint={`${counts.maybe} unsure`}
        />
        <Stat value={counts.arrived} label="At the venue" hint={`${counts.ready} ready to go home`} />
        <Stat
          value={inbound.vehicles}
          label="Cars needed out"
          tone="amber"
          hint={
            inbound.peopleWaiting > 0
              ? `${inbound.peopleWaiting} seats booked`
              : 'No one waiting'
          }
        />
      </div>

      <div className="two-col">
        <div className="stack">
          <div className="card">
            <div className="card-head">
              <div>
                <h2>What needs doing</h2>
                <p className="card-sub">Checked against today&apos;s list</p>
              </div>
            </div>
            <div className="card-body tight">
              <div className="steps">
                {steps.map((step) => (
                  <div key={step.label} className={step.done ? 'step done' : 'step'}>
                    <span className="step-dot">{step.done ? '✓' : '!'}</span>
                    <span>{step.label}</span>
                    <button className="btn sm ghost" onClick={() => onNavigate(step.tab)}>
                      {step.action}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="card">
            <div className="card-head">
              <div>
                <h2>Getting everyone home</h2>
                <p className="card-sub">Once people say they are ready</p>
              </div>
              <span className="spacer" />
              <button className="btn sm" onClick={() => onNavigate('rides')}>
                Plan the ride home
              </button>
            </div>
            <div className="card-body">
              {counts.ready === 0 ? (
                <p className="muted">
                  Nobody has said they are ready yet. When they do — through the WhatsApp screen or
                  by tapping the pill next to their name — they appear here ready to be grouped.
                </p>
              ) : (
                <p>
                  <strong>{counts.ready}</strong>{' '}
                  {counts.ready === 1 ? 'person is' : 'people are'} ready to go home.{' '}
                  {home.vehicles > 0
                    ? `That is ${home.vehicles} ${home.vehicles === 1 ? 'car' : 'cars'} grouped by unit/area.`
                    : 'Add a home unit/area to group them into shared cars.'}
                </p>
              )}
            </div>
          </div>
        </div>

        <div className="stack">
          <div className="card">
            <div className="card-head">
              <div>
                <h2>Meet-up areas</h2>
                <p className="card-sub">Households close enough to share a car</p>
              </div>
            </div>
            <div className="card-body">
              <p className="muted" style={{ fontSize: 13 }}>
                <strong style={{ color: 'var(--ink)' }}>{groupsWithPins.length}</strong> groups within{' '}
                {state.settings.clusterRadiusKm} km of each other, plus{' '}
                {state.families.length - groupsWithPins.reduce((n, c) => n + c.families.length, 0)}{' '}
                households grouped by unit/area only.
              </p>
              <div className="row" style={{ marginTop: 12 }}>
                <button className="btn sm" onClick={() => onNavigate('meetups')}>
                  Suggest meeting points
                </button>
              </div>
              {sitePos ? (
                <a
                  className="btn sm ghost"
                  style={{ marginTop: 8 }}
                  href={mapUrl(sitePos, state.settings.venueName)}
                  target="_blank"
                  rel="noreferrer"
                >
                  Venue on the map
                </a>
              ) : null}
            </div>
          </div>

          <div className="card">
            <div className="card-head">
              <div>
                <h2>Latest messages</h2>
                <p className="card-sub">{state.messages.length} logged</p>
              </div>
            </div>
            <div className="card-body">
              {state.messages.length === 0 ? (
                <p className="muted" style={{ fontSize: 13 }}>
                  No WhatsApp messages logged yet.
                </p>
              ) : (
                <div className="stack" style={{ gap: 10 }}>
                  {state.messages.slice(0, 3).map((message) => (
                    <div key={message.id} style={{ fontSize: 13 }}>
                      <span className="muted">
                        {state.families.find((f) => f.id === message.familyId)?.name ?? 'Unknown'}
                      </span>
                      <div>“{message.text}”</div>
                    </div>
                  ))}
                </div>
              )}
              <button
                className="btn sm"
                style={{ marginTop: 12 }}
                onClick={() => onNavigate('messages')}
              >
                Open WhatsApp log
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
