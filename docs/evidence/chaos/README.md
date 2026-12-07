# Chaos reports

Written by `make chaos` (PRD-10, `chaos/README.md`), one folder per campaign: `<date>/` or `<date>-N/`, holding `scoreboard.md`, `results.json` and `iterations/`. The API serves them read-only at `GET /api/v1/chaos/reports` (bind-mounted, CONFLICT_REGISTER N47), and the dashboard shows them on `/chaos`. Both work only on a local stack with chaos enabled.

The files are kept exactly as the runner wrote them; Prettier skips this folder.
