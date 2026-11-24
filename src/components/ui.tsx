import { useEffect, useState, type ReactNode } from 'react';
import { ATTENDANCE_LABEL, type Attendance, type Intent } from '../lib/types';

export function Modal({
  title,
  subtitle,
  onClose,
  children,
  footer,
  wide,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [onClose]);

  return (
    <div
      className="overlay"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className={wide ? 'sheet wide' : 'sheet'}>
        <div className="sheet-head">
          <div>
            <h2>{title}</h2>
            {subtitle ? <p className="card-sub">{subtitle}</p> : null}
          </div>
          <button className="btn ghost icon" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        <div className="sheet-body">{children}</div>
        {footer ? <div className="sheet-foot">{footer}</div> : null}
      </div>
    </div>
  );
}

export function StatusPill({ value }: { value: Attendance }) {
  return <span className={`pill ${value}`}>{ATTENDANCE_LABEL[value]}</span>;
}

export function IntentPill({ value }: { value: Intent }) {
  const labels: Record<Intent, string> = {
    arrived: 'Arrived',
    ready: 'Ready to leave',
    going: 'Coming',
    declined: 'Not coming',
    unknown: 'Unclear',
  };
  return <span className={`pill intent-${value}`}>{labels[value]}</span>;
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
  label?: string;
}) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={option.value === value ? 'active' : ''}
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function Stat({
  value,
  label,
  hint,
  tone,
}: {
  value: number | string;
  label: string;
  hint?: string;
  tone?: 'accent' | 'amber' | 'muted';
}) {
  return (
    <div className={`stat ${tone ?? ''}`}>
      <span className="stat-value">{value}</span>
      <span className="stat-label">{label}</span>
      {hint ? <span className="stat-hint">{hint}</span> : null}
    </div>
  );
}

export function Empty({
  title,
  body,
  action,
}: {
  title: string;
  body: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty">
      <h3>{title}</h3>
      <p>{body}</p>
      {action}
    </div>
  );
}

export function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      const area = document.createElement('textarea');
      area.value = text;
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      area.remove();
      setCopied(true);
    }
  };

  return (
    <button type="button" className="btn sm ghost" onClick={copy}>
      {copied ? 'Copied' : label}
    </button>
  );
}

/** Fills latitude/longitude from the device's position. */
export function LocateButton({
  onLocate,
  label = 'Use my location',
}: {
  onLocate: (pos: { lat: number; lng: number }) => void;
  label?: string;
}) {
  const [status, setStatus] = useState<'idle' | 'busy' | 'error'>('idle');
  const locate = () => {
    if (!navigator.geolocation) {
      setStatus('error');
      return;
    }
    setStatus('busy');
    navigator.geolocation.getCurrentPosition(
      (result) => {
        onLocate({
          lat: Number(result.coords.latitude.toFixed(6)),
          lng: Number(result.coords.longitude.toFixed(6)),
        });
        setStatus('idle');
      },
      () => setStatus('error'),
      { enableHighAccuracy: true, timeout: 12_000 },
    );
  };
  return (
    <div className="locate">
      <button type="button" className="btn sm" onClick={locate} disabled={status === 'busy'}>
        {status === 'busy' ? 'Locating…' : label}
      </button>
      {status === 'error' ? (
        <span className="hint error">Location blocked — type the coordinates instead.</span>
      ) : null}
    </div>
  );
}

export function timeAgo(iso: string, now: number): string {
  const diff = Math.max(0, now - new Date(iso).getTime());
  const minutes = Math.round(diff / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  return `${Math.round(hours / 24)} d ago`;
}
