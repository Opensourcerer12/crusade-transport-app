/**
 * Light, dark, or whatever the device is set to.
 *
 * The choice is kept on this device only: it is a display preference, not part
 * of the shared roster, so it must never travel to another phone through a push.
 */
export type ThemeChoice = 'system' | 'light' | 'dark';

const KEY = 'crusade-transport.theme.v1';

export function loadThemeChoice(): ThemeChoice {
  try {
    const raw = localStorage.getItem(KEY);
    return raw === 'light' || raw === 'dark' ? raw : 'system';
  } catch {
    return 'system';
  }
}

export function resolveTheme(choice: ThemeChoice): 'light' | 'dark' {
  if (choice === 'light' || choice === 'dark') return choice;
  return typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light';
}

export function applyTheme(choice: ThemeChoice): void {
  const theme = resolveTheme(choice);
  document.documentElement.setAttribute('data-theme', theme);
  // Tells the WebView to draw its own scrollbars and form controls to match.
  document.documentElement.style.colorScheme = theme;
}

export function saveThemeChoice(choice: ThemeChoice): void {
  try {
    localStorage.setItem(KEY, choice);
  } catch {
    /* blocked storage: the theme simply does not survive a reload */
  }
  applyTheme(choice);
}

/** Follows the device setting while "Match device" is chosen. */
export function watchSystemTheme(): void {
  if (typeof window.matchMedia !== 'function') return;
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  const follow = () => {
    if (loadThemeChoice() === 'system') applyTheme('system');
  };
  if (media.addEventListener) media.addEventListener('change', follow);
  else if (media.addListener) media.addListener(follow);
}
