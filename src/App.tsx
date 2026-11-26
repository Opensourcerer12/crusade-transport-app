import { useEffect, useState } from 'react';
import AttendanceScreen from './components/Attendance';
import Dashboard from './components/Dashboard';
import Families from './components/Families';
import Meetups from './components/Meetups';
import Messages from './components/Messages';
import Rides from './components/Rides';
import SettingsScreen from './components/Settings';
import SignIn from './components/SignIn';
import { Icon, type IconName } from './components/Icons';
import { useAuth } from './lib/auth';
import { countsOf, useStore } from './lib/store';
import type { TabId } from './lib/types';

const NAV: { id: TabId; label: string; short: string; icon: IconName }[] = [
  { id: 'overview', label: 'Overview', short: 'Overview', icon: 'grid' },
  { id: 'families', label: 'Families', short: 'Families', icon: 'users' },
  { id: 'coming', label: "Who's coming", short: 'Coming', icon: 'check' },
  { id: 'meetups', label: 'Meet-up areas', short: 'Meet-ups', icon: 'pin' },
  { id: 'rides', label: 'Rides', short: 'Rides', icon: 'car' },
  { id: 'messages', label: 'WhatsApp log', short: 'Messages', icon: 'chat' },
  { id: 'settings', label: 'Settings', short: 'Settings', icon: 'sliders' },
];

export default function App() {
  const [tab, setTab] = useState<TabId>('overview');
  const { state, sync } = useStore();
  const { session } = useAuth();
  const counts = countsOf(state);

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [tab]);

  const badges: Partial<Record<TabId, number>> = {
    families: counts.families,
    coming: counts.arrived,
    messages: state.messages.length,
  };

  const titles: Record<TabId, { title: string; sub: string }> = {
    overview: {
      title: state.settings.eventName || 'Crusade Transport',
      sub: `${state.settings.eventDate} · ${state.settings.venueName || 'No venue set yet'}`,
    },
    families: { title: 'Families', sub: 'Households, phone numbers and addresses' },
    coming: { title: "Who's coming", sub: 'Attendance and going-home status for everyone' },
    meetups: { title: 'Meet-up areas', sub: 'Where groups can gather for one pick-up' },
    rides: { title: 'Rides', sub: 'Shared cars to the venue and home again' },
    messages: { title: 'WhatsApp log', sub: 'Messages that update the list for you' },
    settings: { title: 'Settings', sub: 'Function, venue, ride rules and your data' },
  };

  // The roster lives on the server, so nothing is shown until an account is
  // signed in. The local copy is already loaded, ready to sync.
  if (!session) return <SignIn />;

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark">
            <Icon name="route" style={{ color: '#eafff6' }} />
          </span>
          <span className="brand-text">
            <strong>Crusade Transport</strong>
            <span>Coordinator</span>
          </span>
        </div>

        <nav className="nav" aria-label="Sections">
          {NAV.map((item) => (
            <button
              key={item.id}
              className={item.id === tab ? 'nav-item active' : 'nav-item'}
              onClick={() => setTab(item.id)}
              aria-current={item.id === tab ? 'page' : undefined}
            >
              <Icon name={item.icon} />
              <span className="nav-label">{item.label}</span>
              {badges[item.id] ? <span className="nav-badge">{badges[item.id]}</span> : null}
            </button>
          ))}
        </nav>

        <div className="sidebar-foot">
          {counts.families} families · {counts.people} people
          <br />
          {sync.code ? `Shared · ${sync.code}` : 'Saved on this device'}
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <div className="topbar-title">
            <h1>{titles[tab].title}</h1>
            <p>{titles[tab].sub}</p>
          </div>
          <div className="topbar-actions">
            <span className="pill arrived">{counts.arrived} at venue</span>
            <span className="pill ready">{counts.ready} ready</span>
          </div>
        </header>

        <main className="content">
          {/* A roster that stopped reaching the server would otherwise look
              perfectly fine on this device, so say it on every screen. */}
          {sync.code && (sync.status === 'error' || sync.status === 'offline') ? (
            <div className="banner warn" style={{ marginBottom: 12 }}>
              <strong>Not synced.</strong>{' '}
              {sync.error || 'This list has not reached the other devices yet.'}
            </div>
          ) : null}
          {tab === 'overview' ? <Dashboard onNavigate={setTab} /> : null}
          {tab === 'families' ? <Families /> : null}
          {tab === 'coming' ? <AttendanceScreen /> : null}
          {tab === 'meetups' ? <Meetups /> : null}
          {tab === 'rides' ? <Rides /> : null}
          {tab === 'messages' ? <Messages /> : null}
          {tab === 'settings' ? <SettingsScreen /> : null}
        </main>

        <nav className="mobile-nav" aria-label="Sections">
          {NAV.map((item) => (
            <button
              key={item.id}
              className={item.id === tab ? 'active' : ''}
              onClick={() => setTab(item.id)}
              aria-current={item.id === tab ? 'page' : undefined}
            >
              <Icon name={item.icon} />
              {item.short}
            </button>
          ))}
        </nav>
      </div>
    </div>
  );
}
