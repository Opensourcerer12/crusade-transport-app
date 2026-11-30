import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  approveMember,
  changePassword,
  issueResetCode,
  listMembers,
  revokeMember,
  setMemberRole,
  useAuth,
  type EventMember,
} from '../lib/auth';
import { inviteLink, inviteText, loadInvite, shareInvite } from '../lib/invite';
import { bridgeStatus, webhookUrl, type BridgeStatus } from '../lib/whatsappBridge';
import { useNow, useStore } from '../lib/store';
import { loadThemeChoice, saveThemeChoice, type ThemeChoice } from '../lib/theme';
import { CopyButton, LocateButton, timeAgo } from './ui';
import { Icon } from './Icons';
import type { AppState } from '../lib/types';
import type { SyncInfo } from '../lib/store';

/**
 * The WhatsApp line is optional and lives on the server, so this card only
 * reports whether it is wired up and shows the address to paste into OpenWA.
 * Incoming messages are logged in the inbox without anyone touching this screen.
 */
function WhatsAppCard({ code }: { code: string }) {
  const [status, setStatus] = useState<BridgeStatus | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    bridgeStatus()
      .then((next) => {
        if (live) setStatus(next);
      })
      .catch((err) => {
        if (live) setError(err instanceof Error ? err.message : 'Could not read the bridge.');
      });
    return () => {
      live = false;
    };
  }, []);

  return (
    <div className="card">
      <div className="card-head">
        <div>
          <h2>WhatsApp line</h2>
          <p className="card-sub">
            When someone on this roster messages the transport line, the app logs it and updates
            their status by itself — no copying messages across.
          </p>
        </div>
      </div>
      <div className="card-body">
        {error ? <div className="banner warn">{error}</div> : null}
        {!status && !error ? <p className="hint">Checking the line…</p> : null}
        {status && !status.configured ? (
          <div className="banner warn">
            <div>
              <strong>Not connected yet.</strong>
              <p className="hint" style={{ marginTop: 4 }}>
                The line needs a self-hosted OpenWA gateway. Set these on the deployment (Sites →
                Secrets): <code>OPENWA_API_KEY</code>,{' '}
                <code>OPENWA_SESSION_ID</code>, <code>OPENWA_WEBHOOK_SECRET</code> and{' '}
                <code>WHATSAPP_EVENT_CODE</code>. The gateway machine publishes its own address. Until then
                people can still call, and messages can
                be pasted in on the Messages screen.
              </p>
            </div>
          </div>
        ) : null}
        {status && status.configured ? (
          <div className="stack" style={{ gap: 10 }}>
            <div className="row" style={{ alignItems: 'center', gap: 8 }}>
              <span className={`pill ${status.reachable ? 'going' : 'muted'}`}>
                {status.reachable ? 'Gateway answering' : 'Gateway not answering'}
              </span>
              {status.session ? <span className="hint">Session {status.session}</span> : null}
            </div>
            {status.event && status.event !== code ? (
              <div className="banner warn">
                The line is set to code {status.event}, not {code}, so its messages will not appear
                here. Change <code>WHATSAPP_EVENT_CODE</code> to {code} to fix that.
              </div>
            ) : null}
            {!status.hasSecret ? (
              <div className="banner warn">
                <code>OPENWA_WEBHOOK_SECRET</code> is missing, so deliveries from the gateway will be
                refused.
              </div>
            ) : null}
            <div className="row" style={{ gap: 6 }}>
              <CopyButton text={webhookUrl()} label="Copy webhook address" />
            </div>
            <p className="hint">
              In OpenWA, add a webhook for the session with this address, the event{' '}
              <code>message.received</code>, and the same secret as{' '}
              <code>OPENWA_WEBHOOK_SECRET</code>:
              {' '}
              <span style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', wordBreak: 'break-all' }}>
                {webhookUrl()}
              </span>
            </p>
            <p className="hint">
              The line also answers people by itself. <code>ARRIVED</code>, <code>READY</code>,{' '}
              <code>NOT COMING</code> and <code>HELP</code> get a short reply back, and the reply is
              kept next to the message on the WhatsApp screen. Add{' '}
              <code>WHATSAPP_BOT</code> = <code>off</code> to the deployment to keep it quiet.
            </p>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function SyncLine({ sync, now }: { sync: SyncInfo; now: number }) {
  if (sync.status === 'syncing') return <>Syncing…</>;
  if (sync.status === 'offline') {
    return <>Offline — changes are saved on this device and sync when the signal returns.</>;
  }
  if (sync.status === 'error') {
    return <>Not reaching the server right now. Your list is safe on this device.</>;
  }
  if (sync.pending) return <>Sending your latest changes…</>;
  if (sync.lastSyncedAt) {
    return <>Up to date · synced {timeAgo(new Date(sync.lastSyncedAt).toISOString(), now)}</>;
  }
  return <>Connected — changes sync automatically.</>;
}

const THEMES: { id: ThemeChoice; label: string }[] = [
  { id: 'system', label: 'Match device' },
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
];

/** A display preference for this device only; it is never part of the roster. */
function AppearanceCard() {
  const [choice, setChoice] = useState<ThemeChoice>(loadThemeChoice);

  const pick = (next: ThemeChoice) => {
    setChoice(next);
    saveThemeChoice(next);
  };

  return (
    <div className="card">
      <div className="card-head">
        <div>
          <h2>Appearance</h2>
          <p className="card-sub">
            Dark is easier on the eyes at night. This setting stays on this device.
          </p>
        </div>
      </div>
      <div className="card-body">
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          {THEMES.map((theme) => (
            <button
              key={theme.id}
              className={`btn sm ${choice === theme.id ? 'primary' : 'ghost'}`}
              aria-pressed={choice === theme.id}
              onClick={() => pick(theme.id)}
            >
              {theme.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

export default function SettingsScreen() {
  const {
    state,
    updateSettings,
    replaceState,
    resetDemo,
    clearAll,
    sync,
    createSharedEvent,
    joinSharedEvent,
    claimSharedEvent,
    checkPendingJoin,
    cancelPendingJoin,
    leaveSharedEvent,
    syncNow,
  } = useStore();
  const now = useNow();
  const { user, signOut } = useAuth();
  // A member still works the roster; only an admin changes how it is set up.
  const canManage = sync.role !== 'member';
  // The code whose list is on this phone: the one it is on, or the one it stopped
  // syncing but still holds the roster from.
  const from = sync.code ?? sync.leftCode;
  const fileRef = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState('');
  const [joinCode, setJoinCode] = useState(() => loadInvite() ?? '');
  const [inviteNote, setInviteNote] = useState('');
  const [sharing, setSharing] = useState(false);

  const share = async () => {
    if (!sync.code || sharing) return;
    setSharing(true);
    setInviteNote('');
    try {
      const outcome = await shareInvite(sync.code, state.settings.eventName);
      setInviteNote(
        outcome === 'shared'
          ? 'Invite sent.'
          : outcome === 'copied'
            ? 'Invite copied — paste it into WhatsApp or a text message.'
            : outcome === 'cancelled'
              ? ''
              : 'This device would not share the invite. Copy the code instead.',
      );
    } finally {
      setSharing(false);
    }
  };

  const claim = () => {
    if (!sync.code) return;
    if (
      !confirm(
        `Claim ${sync.code}?\n\nIf nobody has claimed this code yet, you become its admin and can manage access for everyone on it. If it already has an admin, they approve this account before the roster opens.`,
      )
    ) {
      return;
    }
    void claimSharedEvent();
  };

  const join = () => {
    const target = joinCode.trim().toUpperCase();
    if (!from) {
      const local = state.families.length
        ? `\n\nOnce approved, the ${state.families.length} families on this phone are added to ${target}, and its roster is added here.`
        : '';
      if (
        !confirm(
          `Ask to join ${target}?\n\nIf nobody has claimed this code yet, you become its admin. Otherwise an admin on it approves this account before the roster opens here.${local}`,
        )
      ) {
        return;
      }
    } else {
      const unsent = sync.pending
        ? `\n\nSome changes on this phone have not reached ${from} yet, and they will be dropped.`
        : '';
      if (
        !confirm(
          `Ask to join ${target}?\n\nAn admin on ${target} must approve this account first. Once they do, the list here is replaced by ${target}'s roster. Nothing on ${from} changes, and any other devices on it stay on it.${unsent}`,
        )
      ) {
        return;
      }
    }
    void joinSharedEvent(target);
  };

  const exportData = () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `crusade-transport-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    setStatus('Backup downloaded.');
  };

  const importData = async (file: File) => {
    try {
      const parsed = JSON.parse(await file.text()) as AppState;
      if (!parsed || !Array.isArray(parsed.families)) {
        setStatus('That file is not a Crusade Transport backup.');
        return;
      }
      replaceState({
        version: 1,
        settings: parsed.settings,
        families: parsed.families,
        spots: Array.isArray(parsed.spots) ? parsed.spots : [],
        messages: Array.isArray(parsed.messages) ? parsed.messages : [],
        messageTombstones: Array.isArray(parsed.messageTombstones)
          ? parsed.messageTombstones
          : [],
      });
      setStatus(`Loaded ${parsed.families.length} families from the backup.`);
    } catch {
      setStatus('Could not read that file.');
    }
  };

  return (
    <div className="stack">
      <div className="card">
        <div className="card-head">
          <div>
            <h2>Your account</h2>
            <p className="card-sub">
              {user?.name} · {user?.email}
              {sync.code
                ? ` · ${sync.role === 'admin' ? 'Admin' : sync.role === 'member' ? 'User' : 'No access yet'}`
                : ''}
            </p>
          </div>
          <span className="spacer" />
          <button className="btn sm ghost" onClick={() => void signOut()}>
            Sign out
          </button>
        </div>
        <div className="card-body">
          <PasswordCard />
        </div>
      </div>

      <AppearanceCard />

      <div className="card">
        <div className="card-head">
          <div>
            <h2>Shared roster</h2>
            <p className="card-sub">
              One code keeps your phone and the laptop on the same list. Editing still works with
              no signal at the venue, then catches up when the connection returns.
            </p>
          </div>
        </div>
        <div className="card-body">
          {sync.pendingCode ? (
            <div className="banner warn" style={{ marginBottom: 12 }}>
              <div>
                <strong>Waiting for approval on {sync.pendingCode}.</strong>
                <p className="hint" style={{ marginTop: 4 }}>
                  The code is an invite. An admin on {sync.pendingCode} approves each new phone
                  before its roster opens, so nothing from that event is shown here yet. This
                  screen switches over by itself once the account is approved.
                </p>
                <div className="row" style={{ marginTop: 8 }}>
                  <button className="btn sm primary" onClick={() => void checkPendingJoin()}>
                    Check again
                  </button>
                  <button className="btn sm ghost" onClick={cancelPendingJoin}>
                    Stop waiting
                  </button>
                </div>
              </div>
            </div>
          ) : null}
          {sync.code ? (
            <div className="stack" style={{ gap: 10 }}>
              {sync.needsClaim ? (
                <div className="banner warn">
                  <div>
                    <strong>This account has not claimed {sync.code} yet.</strong>
                    <p className="hint" style={{ marginTop: 4 }}>
                      Claiming is the step that gives you access. If nobody has claimed this code
                      yet, you become its admin and can manage access for everyone on it.
                    </p>
                    <button className="btn sm primary" style={{ marginTop: 8 }} onClick={claim}>
                      Claim code {sync.code}
                    </button>
                  </div>
                </div>
              ) : null}
              <div className="row" style={{ alignItems: 'center', gap: 8 }}>
                <span className="event-code">{sync.code}</span>
                <CopyButton text={sync.code} label="Copy code" />
                <button className="btn sm ghost" onClick={() => void syncNow()}>
                  Sync now
                </button>
              </div>
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <button className="btn sm primary" onClick={() => void share()} disabled={sharing}>
                  {sharing ? 'Working…' : 'Share invite'}
                </button>
                <CopyButton
                  text={inviteText(sync.code, state.settings.eventName)}
                  label="Copy invite"
                />
              </div>
              {inviteNote ? <p className="hint">{inviteNote}</p> : null}
              <p className="hint">
                The invite is a link that opens this app with the code already filled in:{' '}
                <span
                  style={{
                    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                    wordBreak: 'break-all',
                  }}
                >
                  {inviteLink(sync.code)}
                </span>
              </p>
              <p className="hint">
                Anyone without the link can still type the code on their own device. Either way an
                admin approves each new phone in <strong>Who has access</strong> below before it
                can read this roster.
              </p>
              <p className="hint">
                <SyncLine sync={sync} now={now} />
              </p>
              <div className="row">
                <button
                  className="btn sm danger"
                  onClick={() => {
                    if (
                      confirm(
                        'Stop syncing on this device? The list stays here and no longer matches the shared roster. To move to a different event instead, type its code below.',
                      )
                    ) {
                      leaveSharedEvent();
                    }
                  }}
                >
                  Stop syncing on this device
                </button>
              </div>
            </div>
          ) : (
            <div className="stack" style={{ gap: 12 }}>
              <div className="row">
                <button
                  className="btn primary"
                  onClick={() => void createSharedEvent()}
                  disabled={sync.status === 'syncing'}
                >
                  Create a shared event
                </button>
              </div>
              <p className="hint">You get a 6-character code to type on your other devices.</p>
              <p className="hint">
                If nobody has claimed a code yet, the first person to join it becomes its admin.
              </p>
            </div>
          )}
          <div className="field" style={{ marginTop: 12 }}>
            <label htmlFor="join-code">
              {from ? 'Move this phone to a different event' : 'Join a shared event'}
            </label>
            <div className="row" style={{ gap: 6 }}>
              <input
                id="join-code"
                className="input"
                value={joinCode}
                onChange={(event) => setJoinCode(event.target.value.toUpperCase())}
                placeholder="7KQ4MP"
                maxLength={6}
                autoCapitalize="characters"
                style={{
                  maxWidth: 160,
                  letterSpacing: '0.2em',
                  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                }}
              />
              <button
                className="btn"
                onClick={join}
                disabled={
                  sync.status === 'syncing' ||
                  joinCode.length !== 6 ||
                  joinCode === sync.code
                }
              >
                {from ? 'Move' : 'Join'}
              </button>
            </div>
            {sync.code ? (
              <span className="hint">
                One code at a time: moving replaces the list on this phone with the code you type.
                The event you are on now stays exactly as it is for everyone else on it.
              </span>
            ) : sync.leftCode ? (
              <span className="hint">
                This phone still holds the list from {sync.leftCode}, which is no longer shared.
                Moving to another code replaces it here.
              </span>
            ) : null}
          </div>
          {sync.notice ? (
            <div className="banner ok" style={{ marginTop: 12 }}>
              {sync.notice}
            </div>
          ) : null}
          {sync.error ? (
            <div className="banner warn" style={{ marginTop: 12 }}>
              {sync.error}
            </div>
          ) : null}
          {sync.code && sync.role === 'member' ? (
            <p className="hint" style={{ marginTop: 12 }}>
              You are a user on this event: you can update attendance and log messages. An admin
              controls settings, clearing the roster and who has access.
            </p>
          ) : null}
        </div>
      </div>

      {sync.code && sync.role === 'admin' ? (
        <AccessCard code={sync.code} currentUserId={user?.id ?? ''} />
      ) : null}

      {sync.code && sync.role === 'admin' ? <WhatsAppCard code={sync.code} /> : null}

      <fieldset className="fieldset" disabled={!canManage}>
      <div className="card">
        <div className="card-head">
          <div>
            <h2>The function</h2>
            <p className="card-sub">Shown at the top of every screen and in run sheets</p>
          </div>
        </div>
        <div className="card-body">
          <div className="form-grid">
            <div className="field span-2">
              <label htmlFor="event-name">Function name</label>
              <input
                id="event-name"
                className="input"
                value={state.settings.eventName}
                onChange={(event) => updateSettings({ eventName: event.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="event-date">Date</label>
              <input
                id="event-date"
                className="input"
                type="date"
                value={state.settings.eventDate}
                onChange={(event) => updateSettings({ eventDate: event.target.value })}
              />
            </div>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <div>
            <h2>Venue</h2>
            <p className="card-sub">Where everyone is going — also the evening pick-up spot</p>
          </div>
        </div>
        <div className="card-body">
          <div className="form-grid">
            <div className="field span-2">
              <label htmlFor="venue-name">Venue name and address</label>
              <input
                id="venue-name"
                className="input"
                placeholder="Tafawa Balewa Square, Lagos Island"
                value={state.settings.venueName}
                onChange={(event) => updateSettings({ venueName: event.target.value })}
              />
            </div>
            <div className="field">
              <label>Pin</label>
              <div className="row" style={{ gap: 6 }}>
                <input
                  className="input"
                  style={{ width: 96 }}
                  placeholder="lat"
                  inputMode="decimal"
                  value={state.settings.venueLat ?? ''}
                  onChange={(event) =>
                    updateSettings({
                      venueLat: event.target.value === '' ? undefined : Number(event.target.value),
                    })
                  }
                />
                <input
                  className="input"
                  style={{ width: 96 }}
                  placeholder="lng"
                  inputMode="decimal"
                  value={state.settings.venueLng ?? ''}
                  onChange={(event) =>
                    updateSettings({
                      venueLng: event.target.value === '' ? undefined : Number(event.target.value),
                    })
                  }
                />
              </div>
              <LocateButton
                label="Pin where I am standing"
                onLocate={(pos) => updateSettings({ venueLat: pos.lat, venueLng: pos.lng })}
              />
            </div>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <div>
            <h2>Ride rules</h2>
            <p className="card-sub">How the app splits people into cars</p>
          </div>
        </div>
        <div className="card-body">
          <div className="form-grid">
            <div className="field">
              <label htmlFor="seats">Seats per car</label>
              <input
                id="seats"
                className="input"
                type="number"
                min={1}
                max={8}
                value={state.settings.seatsPerVehicle}
                onChange={(event) =>
                  updateSettings({
                    seatsPerVehicle: Math.min(8, Math.max(1, Number(event.target.value) || 1)),
                  })
                }
              />
              <span className="hint">UberX is usually 4 passengers.</span>
            </div>
            <div className="field">
              <label htmlFor="group-km">Group households within (km)</label>
              <input
                id="group-km"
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
            </div>
            <div className="field">
              <label htmlFor="snap-km">Prefer saved landmarks within (km)</label>
              <input
                id="snap-km"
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
            </div>
          </div>
        </div>
      </div>

      </fieldset>

      <div className="card">
        <div className="card-head">
          <div>
            <h2>Your data</h2>
            <p className="card-sub">
              Saved on this device. Keep a backup before changing phones.
            </p>
          </div>
        </div>
        <div className="card-body">
          <div className="row">
            <button className="btn" onClick={exportData}>
              <Icon name="download" width={15} height={15} /> Download backup
            </button>
            <button className="btn" onClick={() => fileRef.current?.click()}>
              <Icon name="upload" width={15} height={15} /> Restore backup
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json"
              style={{ display: 'none' }}
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void importData(file);
                event.target.value = '';
              }}
            />
            <button
              className="btn ghost"
              disabled={!canManage}
              onClick={() => {
                if (
                  confirm(
                    sync.code
                      ? `Load the sample households? They will be added to shared code ${sync.code}, so every device on it sees them.`
                      : 'Replace everything with the sample data?',
                  )
                ) {
                  resetDemo();
                }
              }}
            >
              Load sample data
            </button>
            <button
              className="btn danger"
              disabled={!canManage}
              onClick={() => {
                if (
                  confirm(
                    sync.code
                      ? `Start empty also clears the shared roster for everyone on code ${sync.code}.\n\nEvery family, landmark and message is removed from this device and from the shared list, and the other devices will lose them too. This cannot be undone.\n\nClear everything?`
                      : 'Delete every family, landmark and message on this device?',
                  )
                ) {
                  clearAll();
                }
              }}
            >
              Start empty
            </button>
          </div>
          {status ? (
            <div className="banner ok" style={{ marginTop: 12 }}>
              {status}
            </div>
          ) : null}
          <p className="hint" style={{ marginTop: 12 }}>
            {state.families.length} families · {state.spots.length} landmarks ·{' '}
            {state.messages.length} messages
          </p>
        </div>
      </div>
    </div>
  );
}

/**
 * Changing your own password needs no admin: it asks for the current one, so a
 * phone left signed in cannot lock its owner out.
 */
function PasswordCard() {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState('');
  const [error, setError] = useState('');

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    setDone('');
    try {
      await changePassword(current, next);
      setCurrent('');
      setNext('');
      setDone('Password changed. Your other devices were signed out.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not change the password.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="form-grid" onSubmit={(event) => void submit(event)}>
      <div className="field">
        <label htmlFor="password-current">Current password</label>
        <input
          id="password-current"
          className="input"
          type="password"
          autoComplete="current-password"
          value={current}
          onChange={(event) => setCurrent(event.target.value)}
          required
        />
      </div>
      <div className="field">
        <label htmlFor="password-next">New password</label>
        <input
          id="password-next"
          className="input"
          type="password"
          autoComplete="new-password"
          minLength={8}
          value={next}
          onChange={(event) => setNext(event.target.value)}
          required
        />
        <span className="hint">
          At least 8 characters. Other devices sign out; this one stays signed in.
        </span>
      </div>
      <div className="field span-2">
        <div className="row">
          <button className="btn" type="submit" disabled={busy || !current || next.length < 8}>
            {busy ? 'Working…' : 'Change password'}
          </button>
        </div>
        {done ? (
          <div className="banner ok" style={{ marginTop: 10 }}>
            {done}
          </div>
        ) : null}
        {error ? (
          <div className="banner warn" style={{ marginTop: 10 }}>
            {error}
          </div>
        ) : null}
      </div>
    </form>
  );
}

function AccessCard({ code, currentUserId }: { code: string; currentUserId: string }) {
  const [members, setMembers] = useState<EventMember[]>([]);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState('');
  const [reset, setReset] = useState<{ name: string; code: string; minutes: number } | null>(null);

  const load = async (quiet = false) => {
    try {
      setMembers(await listMembers(code));
      setError('');
    } catch (err) {
      // A background check must not replace a useful message with a blip.
      if (!quiet) setError(err instanceof Error ? err.message : 'Could not read who has access.');
    }
  };

  useEffect(() => {
    void load();
    // New requests should appear without reopening Settings, so the list is
    // refreshed quietly while this card is on screen.
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load(true);
    }, 20_000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code]);

  const revoke = async (member: EventMember) => {
    const question =
      member.status === 'pending'
        ? `Decline ${member.name}'s request to join? They will not see this roster.`
        : `Remove ${member.name} from this event? They lose access to the roster.`;
    if (!confirm(question)) return;
    setBusyId(member.userId);
    try {
      await revokeMember(code, member.userId);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove that person.');
    } finally {
      setBusyId('');
    }
  };

  const approve = async (member: EventMember) => {
    setBusyId(member.userId);
    try {
      await approveMember(code, member.userId);
      await load(true);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not approve that person.');
    } finally {
      setBusyId('');
    }
  };

  const resetFor = async (member: EventMember) => {
    if (
      !confirm(
        `Create a reset code for ${member.name}?\n\nThey enter it on the sign-in screen with “Forgot your password?”. The code works once, and using it signs them out on every device.`,
      )
    ) {
      return;
    }
    setBusyId(member.userId);
    try {
      const result = await issueResetCode(code, member.userId);
      setReset({ name: member.name, code: result.code, minutes: result.minutes });
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create a reset code.');
    } finally {
      setBusyId('');
    }
  };

  const change = async (member: EventMember) => {
    const next = member.role === 'admin' ? 'member' : 'admin';
    setBusyId(member.userId);
    try {
      await setMemberRole(code, member.userId, next);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not change that role.');
    } finally {
      setBusyId('');
    }
  };

  const waiting = members.filter((member) => member.status === 'pending');
  const active = members.filter((member) => member.status !== 'pending');

  return (
    <div className="card">
      <div className="card-head">
        <div>
          <h2>Who has access</h2>
          <p className="card-sub">
            Admins can change settings, clear the roster and appoint other admins. Users can work
            the list. A new phone waits here until an admin approves it.
          </p>
        </div>
      </div>
      <div className="card-body">
        {error ? <div className="banner warn">{error}</div> : null}
        {reset ? (
          <div className="banner ok">
            <div>
              <strong>
                Reset code for {reset.name}: {reset.code}
              </strong>
              <p className="hint" style={{ marginTop: 4 }}>
                Read it to them. They choose “Forgot your password?” on the sign-in screen, enter
                this code with a new password, and it stops working once used. It expires in{' '}
                {reset.minutes} minutes.
              </p>
              <button className="btn sm ghost" style={{ marginTop: 8 }} onClick={() => setReset(null)}>
                Done
              </button>
            </div>
          </div>
        ) : null}
        {waiting.length ? (
          <div className="stack" style={{ gap: 8, marginBottom: 12 }}>
            <strong>Waiting for approval</strong>
            <p className="hint">
              These accounts typed the code. They see nothing from this event until an admin here
              approves them.
            </p>
            {waiting.map((member) => (
              <div className="access-row" key={member.userId}>
                <div className="cell-person">
                  <strong>{member.name}</strong>
                  <span className="cell-sub">{member.email}</span>
                </div>
                <span className="pill muted">Waiting</span>
                <button
                  className="btn sm primary"
                  disabled={busyId === member.userId}
                  onClick={() => void approve(member)}
                >
                  Approve
                </button>
                <button
                  className="btn sm danger"
                  disabled={busyId === member.userId}
                  onClick={() => void revoke(member)}
                >
                  Decline
                </button>
              </div>
            ))}
          </div>
        ) : null}
        <div className="access-list">
          {active.map((member) => (
            <div className="access-row" key={member.userId}>
              <div className="cell-person">
                <strong>
                  {member.name}
                  {member.userId === currentUserId ? ' (you)' : ''}
                </strong>
                <span className="cell-sub">{member.email}</span>
              </div>
              <span className={`pill ${member.role === 'admin' ? 'going' : 'muted'}`}>
                {member.role === 'admin' ? 'Admin' : 'User'}
              </span>
              <button
                className="btn sm ghost"
                disabled={
                  busyId === member.userId ||
                  (member.userId === currentUserId && member.role === 'admin')
                }
                onClick={() => void change(member)}
              >
                {member.role === 'admin' ? 'Make user' : 'Make admin'}
              </button>
              <button
                className="btn sm ghost"
                disabled={busyId === member.userId}
                onClick={() => void resetFor(member)}
              >
                Reset password
              </button>
              {member.userId !== currentUserId ? (
                <button
                  className="btn sm danger"
                  disabled={busyId === member.userId}
                  onClick={() => void revoke(member)}
                >
                  Remove
                </button>
              ) : null}
            </div>
          ))}
          {members.length === 0 && !error ? <p className="hint">Loading…</p> : null}
        </div>
      </div>
    </div>
  );
}
