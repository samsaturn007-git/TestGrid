# Accessibility notes (PRD-13 FR-5)

What the dashboard does for keyboard, screen reader and low-vision users, how that is tested, and what is not covered. The target is WCAG 2.2 level AA.

## What is built in

- **Structure.**
  - A skip link, landmarks (`header`, `nav`, `main`) and one `h1` per page.
  - On navigation, focus moves to `<main>` (PRD-05 T1).
- **Keyboard.**
  - Every control is a native button, link or form field, so it is reachable with the keyboard. Only one path is tested end to end with the keyboard alone: start a run, land on its page, cancel it (below).
  - The new-run dialog is a native `<dialog>` opened with `showModal()`, so the browser keeps focus inside it and `Esc` closes it. The case drawer closes on `Esc`. Both give focus back to the control that opened them (`NewRunProvider.tsx`, `RunDetailPage.tsx`).
  - One visible focus ring (`docs/design/tokens.css`).
- **Status is never colour alone.**
  - `StatusBadge` pairs every status colour with its word and an icon (`docs/design/tokens.json`).
  - Every badge has an `aria-label` such as `Target: FAILED`, including the dense ones in the browser matrix.
- **Live updates.**
  - Live-update state and refreshes are announced through live regions (`LiveNote`, `RefreshNotice`). Errors use `role="alert"`.
  - Announcements are not rate-limited: a run with many targets finishing at once produces several in a row.
- **Themes and motion.**
  - Dark and light themes, both checked for contrast.
  - `prefers-reduced-motion` turns off transitions (`docs/design/tokens.css`).
- **Empty, loading and error states** are explicit text on every page (`web/src/components/States.tsx`), never a blank area.

## How it is tested

| Layer | What runs | Covers | Where |
|---|---|---|---|
| Real browser | axe-core through `@axe-core/playwright`, tags `wcag2a wcag2aa wcag21a wcag21aa wcag22aa`, colour contrast **on**; any serious or critical finding fails | overview, runs with filters, run detail with cases open, PRD-06 timeline and case drawer, suites, the new-run dialog with field errors, policy, quarantines, workers with the scheduler panel, benchmarks, not found; each in dark **and** light | [`web/e2e/a11y.spec.ts`](../web/e2e/a11y.spec.ts), run by `make dashboard-e2e` and in CI's compose job |
| Real browser | keyboard only: start a run, land on its page, cancel it | PRD-05 AC-4 | [`web/e2e/dashboard.spec.ts`](../web/e2e/dashboard.spec.ts) |
| Component (jsdom) | axe on the rendered component, colour contrast **off** (jsdom has no layout) | every page and panel, including compare, failure groups, case history and chaos, which the real-browser run does not open | `web/src/**/*.test.tsx` through [`web/src/test/axe.ts`](../web/src/test/axe.ts) |

Results: [`docs/evidence/PRD-05.md`](evidence/PRD-05.md) (AC-4), and every later PRD's evidence for the pages it added.

## Known gaps

- **No manual screen-reader pass** with VoiceOver or NVDA has been recorded. axe finds about a third to a half of WCAG issues, so automated checks alone don't make the dashboard "accessible".
- **Colour contrast in a real browser is not checked** on the compare, failure-group, case-history and chaos pages, which only have component-level axe.
- **Charts.** The benchmark charts are images in the docs. The dashboard's `/benchmarks` page shows its numbers in a table.
- **The Playwright trace viewer** that opens from a case is Playwright's own tool and is not tested here.
- **The static demo** (`web/dist-demo`) is the same bundle. It wasn't separately tested with axe.
