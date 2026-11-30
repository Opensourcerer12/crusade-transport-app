import { useMemo, useEffect, useState } from 'react';
import { useNow, useStore } from '../lib/store';
import { detectIntent } from '../lib/whatsapp';
import { bridgeStatus, sendNumber, sendWhatsappMessage } from '../lib/whatsappBridge';
import { IntentPill, timeAgo, Empty } from './ui';
import { Icon } from './Icons';

const SAMPLES = [
  'We have arrived at the venue.',
  'We are ready to go home, please send a car.',
  'I am coming, I will be there by 8.',
  'Sorry, we cannot make it today.',
];

export default function Messages() {
  const { state, logMessage, undoMessage, deleteMessage } = useStore();
  const now = useNow();
  const [familyId, setFamilyId] = useState(state.families[0]?.id ?? '');
  const [memberId, setMemberId] = useState('');
  const [text, setText] = useState('');
  const [result, setResult] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState('');
  const [bridge, setBridge] = useState<{ configured: boolean; reachable: boolean } | null>(null);
  const [sentTo, setSentTo] = useState('');

  const family = state.families.find((f) => f.id === familyId);
  const intent = useMemo(() => detectIntent(text), [text]);

  useEffect(() => {
    let live = true;
    bridgeStatus()
      .then((next) => {
        if (live)
          setBridge({
            configured: next.configured,
            reachable: next.reachable,
          });
      })
      .catch(() => {
        if (live) setBridge(null);
      });
    return () => {
      live = false;
    };
  }, []);

  const submit = () => {
    if (!familyId || !text.trim()) return;
    logMessage({ familyId, memberId: memberId || undefined, text, from: family?.phone });
    setResult('');
  };

  const send = async () => {
    const target = sentTo || family?.phone || '';
    if (!bridge?.configured || sending || !text.trim() || !target) return;
    setSending(true);
    setSendError('');
    setResult('');
    try {
      const outcome = await sendWhatsappMessage(target, text);
      if (!outcome.ok) {
        if (!outcome.configured) {
          setSendError('The WhatsApp line has not been set up yet. Paste the message into the inbox instead.');
        } else {
          setSendError(outcome.error ?? (outcome.detail ? `Gateway says: ${outcome.detail}` : 'Sending failed.'));
        }
        return;
      }
      setResult(`Sent to ${sendNumber(target)} via WhatsApp.`);
      setSentTo('');
    } catch (err) {
      setSendError(err instanceof Error ? err.message : 'Sending failed.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="stack">
      <div className="banner">
        <Icon name="chat" width={17} height={17} style={{ flex: 'none', marginTop: 1 }} />
        <div>
          <strong>How this works:</strong> when someone messages the transport line, the app reads
          it and updates their status — no retyping, no chasing the attendance sheet. If the
          WhatsApp line is connected, those messages appear here by themselves. If it is not, paste
          what they sent against the right household and it is read the same way.
        </div>
      </div>

      <div className="two-col">
        <div className="card">
          <div className="card-head">
            <div>
              <h2>Log a message</h2>
              <p className="card-sub">From a phone call, a WhatsApp forward or a text</p>
            </div>
          </div>
          <div className="card-body">
            <div className="form-grid">
              <div className="field">
                <label htmlFor="msg-send-to">Send to</label>
                <div className="row" style={{ gap: 6 }}>
                  <input
                    id="msg-send-to"
                    className="input"
                    inputMode="tel"
                    placeholder={family?.phone || '+234 …'}
                    value={sentTo}
                    onChange={(event) => setSentTo(event.target.value)}
                  />
                  {bridge?.configured ? (
                    <button
                      className="btn sm"
                      onClick={() => setSentTo(family?.phone ?? '')}
                      disabled={!family}
                    >
                      Use family line
                    </button>
                  ) : null}
                </div>
                <span className="hint">Leave blank to use the family line.</span>
              </div>
              <div className="field">
                <label htmlFor="msg-family">Household</label>
                <select
                  id="msg-family"
                  className="select"
                  value={familyId}
                  onChange={(event) => {
                    setFamilyId(event.target.value);
                    setMemberId('');
                  }}
                >
                  <option value="">Choose a family…</option>
                  {state.families.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="msg-person">Who said it</label>
                <select
                  id="msg-person"
                  className="select"
                  value={memberId}
                  onChange={(event) => setMemberId(event.target.value)}
                  disabled={!family}
                >
                  <option value="">Everyone in the household</option>
                  {family?.members.map((member) => (
                    <option key={member.id} value={member.id}>
                      {member.name}
                    </option>
                  ))}
                </select>
              </div>
                            <div className="field">
                <label htmlFor="msg-from">From (number, optional)</label>
                <input
                  id="msg-from"
                  className="input"
                  inputMode="tel"
                  placeholder={family?.phone || '+234 …'}
                  value={family?.phone ?? ''}
                  readOnly
                  aria-label="Family line number"
                />
              </div>
              <div className="field span-2">
                <label htmlFor="msg-text">Message</label>
                <textarea
                  id="msg-text"
                  className="textarea"
                  placeholder={family
                    ? `Reply to ${family.name}, or paste what they sent…`
                    : 'Type the reply or paste what they sent…'}
                  value={text}
                  onChange={(event) => setText(event.target.value)}
                />
              </div>
            </div>

            <div className="row" style={{ marginTop: 10, gap: 6 }}>
              <span className="hint">App reads this as:</span>
              <IntentPill value={intent} />
            </div>

            <div className="row" style={{ marginTop: 10, gap: 6 }}>
              {SAMPLES.map((sample) => (
                <button key={sample} className="chip" onClick={() => setText(sample)}>
                  {sample.length > 26 ? `${sample.slice(0, 25)}…` : sample}
                </button>
              ))}
            </div>

            {bridge?.configured ? (
              <div className="row" style={{ marginTop: 14, gap: 6 }}>
              <button
                className="btn secondary"
                onClick={send}
                disabled={sending || !text.trim() || (!sentTo && !family)}
              >
                {sending ? 'Sending…' : 'Send to WhatsApp'}
              </button>
              {sendError ? <span className="message-note">{sendError}</span> : null}
            </div>
            ) : null}

            <div className="row" style={{ marginTop: 14 }}>
              <button
                className="btn primary"
                onClick={submit}
                disabled={!familyId || !text.trim()}
              >
                Save and update status
              </button>
              {result ? <span className="message-note">{result}</span> : null}
            </div>
          </div>
        </div
>

        <div className="card">
          <div className="card-head">
            <div>
              <h2>Inbox</h2>
              <p className="card-sub">{state.messages.length} messages logged</p>
            </div>
          </div>
          <div className="card-body tight">
            {state.messages.length === 0 ? (
              <Empty
                title="Nothing logged yet"
                body="Messages you save show here with the status change they caused."
              />
            ) : (
              <div>
                {state.messages.map((message) => {
                  const messageFamily = state.families.find((f) => f.id === message.familyId);
                  const member = messageFamily?.members.find((m) => m.id === message.memberId);
                  return (
                    <div className="message" key={message.id}>
                      <div className="message-top">
                        <strong>{member ? member.name : messageFamily?.name ?? 'Unknown'}</strong>
                        <IntentPill value={message.intent} />
                        <span className="hint" style={{ marginLeft: 'auto' }}>
                          {timeAgo(message.at, now)}
                        </span>
                      </div>
                      <div className="message-text">{message.text}</div>
                      <div className="message-note">{message.note}</div>
                      {message.botReply ? (
                        <div className="message-bot">
                          <Icon name="bot" width={14} height={14} />
                          <span>{message.botReply}</span>
                        </div>
                      ) : null}
                      <div className="row" style={{ gap: 4 }}>
                        {message.before ? (
                          <button className="btn sm ghost" onClick={() => undoMessage(message.id)}>
                            Undo changes
                          </button>
                        ) : null}
                        <button
                          className="btn sm ghost"
                          onClick={() => deleteMessage(message.id)}
                          aria-label="Delete message"
                        >
                          <Icon name="trash" width={13} height={13} />
                        </button>
                        {message.from ? (
                          <span className="hint" style={{ marginLeft: 'auto' }}>
                            {message.from}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
