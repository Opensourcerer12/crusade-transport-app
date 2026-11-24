import { useMemo, useState } from 'react';
import { countsOf, useStore } from '../lib/store';
import { HOME_LABEL, type Attendance, type HomeState } from '../lib/types';
import { Segmented, StatusPill, Stat, Empty } from './ui';

type Filter = 'all' | 'going' | 'arrived' | 'ready' | 'invited' | 'not_going';

export default function AttendanceScreen() {
  const { state, people, setAttendance, setHomeState, markEveryoneReady } = useStore();
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const counts = countsOf(state);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return people.filter(({ family, member }) => {
      if (q && !`${member.name} ${family.name} ${family.area} ${family.phone}`.toLowerCase().includes(q))
        return false;
      switch (filter) {
        case 'going':
          return member.attendance === 'going';
        case 'arrived':
          return member.attendance === 'arrived';
        case 'ready':
          return member.homeState === 'ready';
        case 'invited':
          return member.attendance === 'invited' || member.attendance === 'maybe';
        case 'not_going':
          return member.attendance === 'not_going';
        default:
          return true;
      }
    });
  }, [people, filter, query]);

  return (
    <div className="stack">
      <div className="grid">
        <Stat value={counts.going} label="Coming by car" tone="accent" />
        <Stat value={counts.arrived} label="At the venue" />
        <Stat value={counts.ready} label="Ready to go home" tone="amber" />
        <Stat value={counts.pendingAnswers} label="Not confirmed" tone="muted" />
      </div>

      <div className="card">
        <div className="card-head">
          <div>
            <h2>Everyone on the list</h2>
            <p className="card-sub">
              Tap a status to change it. Tap the going-home pill to cycle: not ready → ready → gone home.
            </p>
          </div>
          <span className="spacer" />
          <button
            className="btn sm"
            onClick={() => {
              if (
                confirm(
                  'Mark everyone who is coming or already at the venue as ready to go home? Use this when the service ends.',
                )
              ) {
                markEveryoneReady();
              }
            }}
          >
            Everyone ready to go home
          </button>
        </div>

        <div className="card-body">
          <div className="toolbar" style={{ marginBottom: 10 }}>
            <input
              className="input search"
              placeholder="Search a person or family…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              aria-label="Search people"
            />
            <Segmented<Filter>
              label="Filter attendance"
              value={filter}
              onChange={setFilter}
              options={[
                { value: 'all', label: `All ${people.length}` },
                { value: 'going', label: `Coming ${counts.going}` },
                { value: 'arrived', label: `At venue ${counts.arrived}` },
                { value: 'ready', label: `Ready ${counts.ready}` },
                { value: 'invited', label: `Unconfirmed ${counts.pendingAnswers}` },
                { value: 'not_going', label: `Not coming ${counts.notGoing}` },
              ]}
            />
          </div>

          {rows.length === 0 ? (
            <Empty title="Nobody matches" body="Try another search or filter." />
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Person</th>
                    <th className="hide-sm">Phone</th>
                    <th>Attendance</th>
                    <th>Going home</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ family, member }) => (
                    <tr key={member.id}>
                      <td>
                        <div className="cell-person">
                          <strong>{member.name}</strong>
                          <span className="cell-sub">
                            {family.name} · {family.area || 'no unit/area'}
                          </span>
                        </div>
                      </td>
                      <td className="hide-sm">
                        {member.phone || family.phone ? (
                          <a href={`tel:${(member.phone || family.phone).replace(/\s/g, '')}`}>
                            {member.phone || family.phone}
                          </a>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      <td>
                        <div className="row" style={{ gap: 8 }}>
                          <StatusPill value={member.attendance} />
                          <select
                            className="select"
                            style={{ width: 'auto', padding: '4px 8px', fontSize: 12.5 }}
                            value={member.attendance}
                            aria-label={`Attendance for ${member.name}`}
                            onChange={(event) =>
                              setAttendance(family.id, member.id, event.target.value as Attendance)
                            }
                          >
                            <option value="invited">Invited</option>
                            <option value="going">Coming</option>
                            <option value="maybe">Maybe</option>
                            <option value="arrived">At venue</option>
                            <option value="not_going">Not coming</option>
                          </select>
                        </div>
                      </td>
                      <td>
                        <HomeCycle
                          value={member.homeState}
                          onChange={(next) => setHomeState(family.id, member.id, next)}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function HomeCycle({
  value,
  onChange,
}: {
  value: HomeState;
  onChange: (value: HomeState) => void;
}) {
  const next: HomeState = value === 'pending' ? 'ready' : value === 'ready' ? 'collected' : 'pending';
  return (
    <button
      type="button"
      className={`pill ${value === 'pending' ? 'muted' : value}`}
      title="Tap to change going-home status"
      onClick={() => onChange(next)}
    >
      {HOME_LABEL[value]}
    </button>
  );
}
