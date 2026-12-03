# worker/cloud-sdk

The BrowserStack SDK for the opt-in **worker-cloud** image only (PRD-09, CONFLICT_REGISTER N44).
It is kept out of the pnpm workspace on purpose: the default worker image, the CI install and
every developer's `pnpm install` never fetch it.

- The SDK is pinned to an exact version (`docs/VERSIONS.md` §1.6). Re-check it on npm on the day
  you change it.
- The lockfile (`package-lock.json`) is generated once, with the developer's go-ahead, by
  `npm install --package-lock-only --ignore-scripts` in this folder. It is then committed, and the
  image installs it with `npm ci --ignore-scripts`.
- Neither `browserstack-node-sdk` nor `browserstack-local` has an install script. The BrowserStack
  Local binary is downloaded **at runtime** the first time a tunnel starts, into the container's
  `HOME` (a tmpfs), so every new container downloads it again (N43).

The worker finds the SDK's runner through `resolveSdkCli` (`worker/src/browserstack/executor.ts`),
which looks in the worker's own `node_modules` first and then here.
