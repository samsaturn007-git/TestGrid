# Read-only public demo (PRD-12 FR-8, T6)

The public demo is a static build of the dashboard that answers from a **recorded sample** (`demo-data/*.json`), captured from real runs on a local stack. It has no backend: no API, no worker, no tokens. Every page carries the banner "Recorded sample. … nothing can be run, changed or downloaded here."

## How it can't run anything

**The client never makes a network request to an API.** In the demo build (`VITE_TESTGRID_DEMO=1`, set by `web/.env.demo`), the client's `send()` answers from the bundled recording before it ever reaches `fetch`:
- A recorded GET returns what the real API returned.
- Any other GET is `404` "Not in the recorded sample".
- Every POST, PUT and DELETE is `405` "Read-only demo".

The live event stream is never opened either. The condition is written inline, so the normal dashboard build drops this branch and doesn't carry the recording.

**The write controls aren't rendered:**
- New run and Start a run;
- the per-suite Run buttons;
- Cancel and Rerun;
- the scheduler form;
- the failure-category override;
- policy editing;
- quarantine suggestions, create and revoke.

Artifact screenshots, traces and log tails say they aren't included, because the demo has no artifact store and can't sign links.

**`scripts/demo-check.mjs` proves both** against the built files. It serves `web/dist-demo` from a bare static file server and browses every main page in headless Chromium. It fails if any request goes to `/api`, if any request isn't a GET, if a write control is visible, if the banner is missing, or if a page shows an error. `pnpm --filter web build:demo` runs it after building.

## Record new data (optional)

```bash
bash scripts/demo-record.sh
```

The script:
1. Stops the dev stack (`make down`; its volumes stay) and starts a separate Compose project, `testgrid-demo`, with new volumes and every engine.
2. Creates a varied set of real runs: three engines, the fixture modes, a sharded run and a rerun of failed targets.
3. Waits for them to finish, then browses the real dashboard and records each GET answer into `demo-data/responses.json` and `demo-data/meta.json`.
4. Refuses to write if a value from `.env` (tokens, passwords, keys) appears in the recording.
5. Removes `testgrid-demo` and only its own volumes, then starts the dev stack again.

It needs `TESTGRID_PROFILE=local` for the fixture modes.

## Build and check

```bash
pnpm --filter web build:demo
```

This writes `web/dist-demo/`, which uses relative asset paths and hash URLs (`…/#/runs/<id>`). Deep links therefore work on any static host without rewrite rules. To look at it locally, serve the folder with any static server, for example:

```bash
python3 -m http.server -d web/dist-demo 8000
```

## Publish on GitHub Pages

Publishing makes the recording public. The developer decides when; nothing in this repository publishes automatically. The repository's CI workflows keep `permissions: contents: read`, so there is no deploy workflow: a Pages deployment needs `pages: write` and `id-token: write`.

1. Build and check: `pnpm --filter web build:demo`.
2. Publish the folder to a `gh-pages` branch from a separate worktree, so your checkout isn't touched. This needs git 2.42 or newer for `--orphan`:

   ```bash
   git worktree add --orphan -b gh-pages ../testgrid-pages
   cp -R web/dist-demo/. ../testgrid-pages/
   git -C ../testgrid-pages add -A
   git -C ../testgrid-pages commit -m "Read-only demo (recorded sample)"
   git -C ../testgrid-pages push origin gh-pages
   ```

3. In the repository settings, go to **Pages** → **Build and deployment** → **Source**, choose **Deploy from a branch**, then select `gh-pages` and `/ (root)`.
4. Open `https://<owner>.github.io/<repo>/`. The page must show the "Recorded sample" banner, and the browser's network panel must show only static files.

Any other static host (Netlify, Cloudflare Pages, an S3 bucket) works the same way: upload `web/dist-demo` as is. No server configuration is needed.
