// PRD-12 FR-8: the read-only public demo. A `vite build --mode demo` bakes VITE_TESTGRID_DEMO=1
// into the bundle; every other build (the dashboard behind nginx, tests) has it unset.

/** True in the static demo build: no backend, recorded data, no write controls. */
export function isDemo(): boolean {
  return import.meta.env.VITE_TESTGRID_DEMO === '1';
}
