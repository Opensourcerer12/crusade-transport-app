import { useCallback, useEffect, useRef, useState } from 'react';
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
import { loadInvite, saveInvite } from './lib/invite';
import { countsOf, useStore } from './lib/store';
import type { TabId } from './lib/types';

/**
 * The sidebar is grouped by what a coordinator is doing at that moment, rather
 * than by screen: what is happening today, the list itself, and the setup that
 * only needs visiting twice.
 */
const NAV_GROUPS: { label: string; items: { id: TabId; label: string; icon: IconName }[] }[] = [
  {
    label: 'Today',
    items: [
      { id: 'overview', label: 'Overview', icon: 'grid' },
      { id: 'coming', label: "Who's coming", icon: 'check' },
      { id: 'messages', label: 'WhatsApp', icon: 'chat' },
    ],
  },
  {
    label: 'Roster',
    items: [
      { id: 'families', label: 'Families', icon: 'users' },
      { id: 'meetups', label: 'Meet-up areas', icon: 'pin' },
      { id: 'rides', label: 'Rides', icon: 'car' },
    ],
  },
  {
    label: 'Setup',
    items: [{ id: 'settings', label: 'Settings', icon: 'sliders' }],
  },
];

/** How far a finger has to travel before letting go refreshes the roster. */
const PULL_TRIGGER = 56;

function RefreshIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="15"
      height="15"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M20 11a8 8 0 1 0-2.4 5.7" />
      <path d="M20 4v7h-7" />
    </svg>
  );
}

export default function App() {
  const [tab, setTab] = useState<TabId>('overview');
  const [menuOpen, setMenuOpen] = useState(false);
  const { state, sync, refreshNow, joinSharedEvent } = useStore();
  const { session } = useAuth();
  const counts = countsOf(state);

  // A code that arrived in a link. It stays here until this account is on that
  // event (a request waiting for approval counts), so a link opened before
  // signing in still works afterwards.
  const [invite, setInvite] = useState<string | null>(loadInvite);

  useEffect(() => {
    if (!invite) return;
    if (invite === sync.code || invite === sync.pendingCode) {
      saveInvite(null);
      setInvite(null);
    }
  }, [invite, sync.code, sync.pendingCode]);

  const dismissInvite = () => {
    saveInvite(null);
    setInvite(null);
  };

  const acceptInvite = () => {
    if (!invite) return;
    const question = sync.code
      ? `Join ${invite}?\n\nAn admin on ${invite} approves this account first. Once they do, the list here is replaced by ${invite}'s roster. Nothing on ${sync.code} is changed.`
      : `Join ${invite}?\n\nAn admin on ${invite} approves this phone before its roster opens here. If nobody has claimed the code yet, you become its admin.`;
    if (!confirm(question)) return;
    void joinSharedEvent(invite);
  };

  const [pull, setPull] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const refreshingRef = useRef(false);

  const refresh = useCallback(async () => {
    if (refreshingRef.current) return;
    refreshingRef.current = true;
    setRefreshing(true);
    try {
      await refreshNow();
    } finally {
      refreshingRef.current = false;
      setRefreshing(false);
    }
  }, [refreshNow]);

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [tab]);

  // Phones get the same sidebar as a drawer, so it needs to close itself when
  // the screen is widened while it is open, and to hold the page still behind it.
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
    };
  }, [menuOpen]);

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const wide = window.matchMedia('(min-width: 861px)');
    const settle = () => {
      if (wide.matches) setMenuOpen(false);
    };
    if (wide.addEventListener) wide.addEventListener('change', settle);
    else if (wide.addListener) wide.addListener(settle);
    return () => {
      if (wide.removeEventListener) wide.removeEventListener('change', settle);
      else if (wide.removeListener) wide.removeListener(settle);
    };
  }, []);

  // Pulling down at the top of the page asks the server again. A phone has no
  // other obvious place to put that gesture, and the laptop gets the button.
  useEffect(() => {
    if (!sync.code) return;
    let startY = 0;
    let distance = 0;
    let active = false;

    const atTop = () => {
      const scroller = document.scrollingElement ?? document.documentElement;
      return scroller.scrollTop <= 0;
    };

    const start = (event: TouchEvent) => {
      if (event.touches.length !== 1 || !atTop()) return;
      active = true;
      startY = event.touches[0].clientY;
      distance = 0;
    };

    const move = (event: TouchEvent) => {
      if (!active) return;
      const delta = event.touches[0].clientY - startY;
      if (delta <= 0 || !atTop()) {
        active = false;
        distance = 0;
        setPull(0);
        return;
      }
      // Hold the page still while the gesture is running, so the pull is not
      // swallowed by the WebView's own overscroll.
      if (delta > 8 && event.cancelable) event.preventDefault();
      distance = Math.min(84, delta * 0.45);
      setPull(distance);
    };

    const end = () => {
      if (!active) return;
      active = false;
      const trigger = distance >= PULL_TRIGGER;
      distance = 0;
      setPull(0);
      if (trigger) void refresh();
    };

    window.addEventListener('touchstart', start, { passive: true });
    window.addEventListener('touchmove', move, { passive: false });
    window.addEventListener('touchend', end);
    window.addEventListener('touchcancel', end);
    return () => {
      window.removeEventListener('touchstart', start);
      window.removeEventListener('touchmove', move);
      window.removeEventListener('touchend', end);
      window.removeEventListener('touchcancel', end);
    };
  }, [refresh, sync.code]);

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
    messages: { title: 'WhatsApp', sub: 'What people sent, and what the line answered' },
    settings: { title: 'Settings', sub: 'Function, venue, ride rules and your data' },
  };

  const syncTone =
    sync.status === 'error' || sync.status === 'offline'
      ? 'bad'
      : sync.status === 'syncing' || sync.pending
        ? 'warn'
        : '';

  const openTab = (id: TabId) => {
    setTab(id);
    setMenuOpen(false);
  };

  // The roster lives on the server, so nothing is shown until an account is
  // signed in. The local copy is already loaded, ready to sync.
  if (!session) return <SignIn />;

  return (
    <div className={menuOpen ? 'app menu-open' : 'app'}>
      <div className="scrim" aria-hidden="true" onClick={() => setMenuOpen(false)} />

      <aside className="sidebar" id="app-sidebar">
        <div className="brand">
          <span className="brand-mark">
            <Icon name="route" />
          </span>
          <span className="brand-text">
            <strong>Crusade Transport</strong>
            <span>Transport desk</span>
          </span>
          <button
            className="drawer-close"
            onClick={() => setMenuOpen(false)}
            aria-label="Close menu"
          >
            <Icon name="close" />
          </button>
        </div>

        <nav className="nav" aria-label="Sections">
          {NAV_GROUPS.map((group) => (
            <div className="nav-group" key={group.label}>
              <span className="nav-heading">{group.label}</span>
              {group.items.map((item) => (
                <button
                  key={item.id}
                  className={item.id === tab ? 'nav-item active' : 'nav-item'}
                  onClick={() => openTab(item.id)}
                  aria-current={item.id === tab ? 'page' : undefined}
                >
                  <Icon name={item.icon} />
                  <span className="nav-label">{item.label}</span>
                  {badges[item.id] ? <span className="nav-badge">{badges[item.id]}</span> : null}
                </button>
              ))}
            </div>
          ))}
        </nav>

        <div className="sidebar-foot">
          <div className="rail-card">
            <span className="rail-label">Shared roster</span>
            <span className="rail-value">
              <span className={`sync-dot ${syncTone}`} />
              {sync.code ? sync.code : 'This device only'}
            </span>
            <span className="rail-value muted">
              {counts.families} families · {counts.people} people
            </span>
          </div>
          <div className="rail-account">
            <span className="rail-label">Signed in</span>
            <span className="rail-value">{session.user.email}</span>
            {sync.role ? <span className="rail-role">{sync.role}</span> : null}
          </div>
        </div>
      </aside>

      <div className="main">
        <div
          className={`pull${refreshing ? ' busy' : ''}`}
          style={{ height: refreshing ? 30 : pull, opacity: refreshing ? 1 : Math.min(1, pull / PULL_TRIGGER) }}
          aria-live="polite"
        >
          {refreshing
            ? 'Checking the shared roster…'
            : pull >= PULL_TRIGGER
              ? 'Release to refresh'
              : 'Pull to refresh'}
        </div>
        <header className="topbar">
          <button
            className="btn ghost icon menu-btn"
            onClick={() => setMenuOpen(true)}
            aria-label="Open menu"
            aria-controls="app-sidebar"
            aria-expanded={menuOpen}
          >
            <Icon name="menu" width={20} height={20} />
          </button>
          <div className="topbar-title">
            <h1>{titles[tab].title}</h1>
            <p>{titles[tab].sub}</p>
          </div>
          <div className="topbar-actions">
            <span className="pill arrived">{counts.arrived} at venue</span>
            <span className="pill ready">{counts.ready} ready</span>
            <button
              className="btn sm ghost refresh-btn"
              onClick={() => void refresh()}
              disabled={refreshing}
              title="Read the shared roster now"
            >
              <RefreshIcon />
              <span className="hide-sm">{refreshing ? 'Refreshing…' : 'Refresh'}</span>
            </button>
          </div>
        </header>

        <main className="content">
          {invite && invite !== sync.code ? (
            <div className="banner ok" style={{ marginBottom: 12 }}>
              <div>
                <strong>You were invited to {invite}.</strong>
                <p className="hint" style={{ marginTop: 4 }}>
                  You are signed in as {session.user.email}. Joining asks an admin on {invite} to
                  approve this account before its roster opens here.
                </p>
                <div className="row" style={{ marginTop: 8 }}>
                  <button
                    className="btn sm primary"
                    onClick={acceptInvite}
                    disabled={sync.status === 'syncing'}
                  >
                    Join {invite}
                  </button>
                  <button className="btn sm ghost" onClick={dismissInvite}>
                    Not now
                  </button>
                </div>
              </div>
            </div>
          ) : null}
          {/* A roster that stopped reaching the server would otherwise look
              perfectly fine on this device, so say it on every screen. */}
          {sync.code && (sync.status === 'error' || sync.status === 'offline') ? (
            <div className="banner warn" style={{ marginBottom: 12 }}>
              <strong>Not synced.</strong>{' '}
              {sync.error || 'This list has not reached the other devices yet.'}
            </div>
          ) : null}
          {tab === 'overview' ? <Dashboard onNavigate={openTab} /> : null}
          {tab === 'families' ? <Families /> : null}
          {tab === 'coming' ? <AttendanceScreen /> : null}
          {tab === 'meetups' ? <Meetups /> : null}
          {tab === 'rides' ? <Rides /> : null}
          {tab === 'messages' ? <Messages /> : null}
          {tab === 'settings' ? <SettingsScreen /> : null}
        </main>
      </div>
    </div>
  );
}
