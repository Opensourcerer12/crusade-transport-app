# Crusade Transport

Installable web app for tracking families at a crusade: who is coming, where
neighbours can meet for one Uber, and who still needs a ride home.

Works on Android and Windows from one URL (install it from the browser's menu),
keeps working offline at the venue, and syncs one shared roster between devices
with a 6-character event code.

## Run locally

```bash
npm install
npm run dev        # http://localhost:3000
```

## Build

```bash
npm run build      # typecheck, then a static build into dist/
```

## How the data is stored

- Every device keeps the full roster in `localStorage`, so the app is usable
  with no signal. Edits are written there first and pushed when the connection
  returns.
- A shared event code (Settings → Shared roster) points at one row in a Cloudflare
  D1 table named `events`. Each push carries a revision number; if another
  device wrote first, the app merges both copies (`src/lib/sync.ts`) instead of
  overwriting them.
- A code is an invite. The first account on a code nobody has claimed becomes its
  admin; every later join waits as `pending` until an admin approves it in
  Settings → Who has access, so a guessed or overheard code shows no names,
  phone numbers or addresses. Join attempts are rate limited per network and per
  account.
- Without the `DB` binding the app still runs, and the Shared roster pane says
  sharing is unavailable.

## Deployment

`worker.js` serves `dist/` through the assets binding and handles `/api/*`.
`sites.deploy.json` is the deployment manifest for that Worker plus the built
assets.

## License

Crusade Transport is free software: you can redistribute it and/or modify it under the terms of the GNU Affero General Public License, version 3 only, as published by the Free Software Foundation. See [LICENSE](LICENSE).
