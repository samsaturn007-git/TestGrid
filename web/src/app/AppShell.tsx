import { IconLayoutSidebar, IconMenu2, IconSearch, IconX } from '@tabler/icons-react';
import * as Tooltip from '@radix-ui/react-tooltip';
import { LayoutGroup, LazyMotion, m, MotionConfig } from 'motion/react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { useCapabilities, useCurrentProject } from '../api/queries.ts';
import { iconButton } from '../components/buttons.ts';
import { NewRunButton } from '../runs/NewRunButton.tsx';
import { NewRunProvider } from '../runs/NewRunProvider.tsx';
import { isTypingTarget, navGroups, type NavEntry } from './nav.ts';
import { ThemeToggle } from './ThemeToggle.tsx';
import { isDemo } from '../demo/mode.ts';

// PRD-12 FR-8: only the static demo build loads the banner (and the recording's date with it).
const DemoBanner =
  import.meta.env.VITE_TESTGRID_DEMO === '1'
    ? lazy(() => import('../demo/DemoBanner.tsx').then((m) => ({ default: m.DemoBanner })))
    : null;

// cmdk stays out of the first-load bundle; it is fetched shortly after the page settles, so
// the first ⌘K opens instantly and keys typed straight away are not lost.
const loadCommandPalette = () => import('./CommandPalette.tsx');
const CommandPalette = lazy(() =>
  loadCommandPalette().then((m) => ({ default: m.CommandPalette })),
);

const loadMotionFeatures = () => import('./motionFeatures.ts').then((mod) => mod.default);

const SIDEBAR_KEY = 'testgrid.sidebar';
const MOBILE_QUERY = '(max-width: 767px)';

function readCollapsed(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_KEY) === 'collapsed';
  } catch {
    return false;
  }
}

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia?.(query).matches ?? false);
  useEffect(() => {
    const mql = window.matchMedia?.(query);
    if (!mql) return;
    const onChange = () => setMatches(mql.matches);
    onChange();
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, [query]);
  return matches;
}

function NavItem({
  item,
  collapsed,
  onNavigate,
}: {
  item: NavEntry;
  collapsed: boolean;
  onNavigate: () => void;
}) {
  const link = (
    <NavLink
      to={item.to}
      onClick={onNavigate}
      end={item.to === '/'}
      className={({ isActive }) =>
        [
          'group relative flex h-[34px] items-center gap-2.5 rounded-chip text-body no-underline outline-offset-0',
          'transition-colors duration-150',
          collapsed ? 'justify-center px-0' : 'px-2.5',
          isActive ? 'font-medium text-text' : 'text-text-secondary hover:text-text',
        ].join(' ')
      }
    >
      {({ isActive }) => (
        <>
          {isActive ? (
            <m.span
              layoutId="nav-active"
              aria-hidden="true"
              className="absolute inset-0 rounded-chip border border-hairline bg-raised shadow-card"
              transition={{ type: 'spring', stiffness: 520, damping: 40 }}
            >
              <span className="absolute inset-y-2 -left-px w-[2px] rounded-full bg-info" />
            </m.span>
          ) : (
            <span
              aria-hidden="true"
              className="absolute inset-0 rounded-chip opacity-0 transition-opacity duration-150 group-hover:bg-raised group-hover:opacity-60"
            />
          )}
          <item.icon
            size={18}
            stroke={isActive ? 2 : 1.6}
            aria-hidden="true"
            className={`relative shrink-0 ${isActive ? 'text-info' : ''}`}
          />
          <span className={collapsed ? 'sr-only' : 'relative truncate'}>{item.label}</span>
        </>
      )}
    </NavLink>
  );

  if (!collapsed) return link;
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>{link}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          side="right"
          sideOffset={10}
          className="z-50 flex items-center gap-2 rounded-chip border border-hairline-strong bg-overlay px-2.5 py-1.5 text-body-sm text-text shadow-popover animate-[tg-pop_140ms_var(--tg-ease-spring)]"
        >
          {item.label}
          {item.shortcut ? (
            <span className="flex gap-0.5" aria-hidden="true">
              <kbd className="tg-kbd">G</kbd>
              <kbd className="tg-kbd">{item.shortcut.toUpperCase()}</kbd>
            </span>
          ) : null}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

function Logo() {
  return (
    <svg width="22" height="22" viewBox="0 0 22 22" fill="none" aria-hidden="true">
      <rect x="1" y="1" width="20" height="20" rx="5" className="stroke-text" strokeWidth="1.5" />
      <path
        d="M7.5 1v20M14.5 1v20M1 7.5h20M1 14.5h20"
        className="stroke-neutral-rim"
        strokeWidth="1"
      />
      <rect x="8.25" y="8.25" width="5.5" height="5.5" rx="1" className="fill-text" />
    </svg>
  );
}

export function AppShell() {
  const { project } = useCurrentProject();
  const capabilities = useCapabilities();
  const location = useLocation();
  const navigate = useNavigate();
  const mainRef = useRef<HTMLElement>(null);
  const firstRender = useRef(true);
  const isMobile = useMediaQuery(MOBILE_QUERY);
  const [collapsedPref, setCollapsedPref] = useState(readCollapsed);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  // The mobile drawer always shows labels; collapsing is a desktop preference.
  const collapsed = collapsedPref && !isMobile;
  const demo = isDemo();

  const groups = useMemo(
    () => navGroups({ projectId: project?.id, demo, chaos: capabilities.data?.chaos === true }),
    [project?.id, demo, capabilities.data?.chaos],
  );

  const toggleSidebar = useCallback(() => {
    setCollapsedPref((was) => {
      const next = !was;
      try {
        localStorage.setItem(SIDEBAR_KEY, next ? 'collapsed' : 'expanded');
      } catch {
        // Storage disabled: the choice lasts for this page only.
      }
      return next;
    });
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => void loadCommandPalette(), 1500);
    return () => clearTimeout(timer);
  }, []);

  // A route change moves focus to the new page's content, so screen-reader and keyboard users
  // start at the top of what changed rather than at the link they just pressed.
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    mainRef.current?.focus();
  }, [location.pathname]);

  // ⌘K / Ctrl+K opens the palette anywhere; `[` toggles the sidebar and `g` then a letter jumps
  // to a page, both only outside text fields so they never steal typing.
  useEffect(() => {
    let pendingG = 0;
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((open) => !open);
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target)) return;
      if (document.querySelector('dialog[open], [role="dialog"]')) return;
      if (e.key === '[') {
        toggleSidebar();
        return;
      }
      const key = e.key.toLowerCase();
      if (key === 'g') {
        pendingG = Date.now();
        return;
      }
      if (pendingG && Date.now() - pendingG < 1200) {
        pendingG = 0;
        const target = groups.flatMap((g) => g.items).find((i) => i.shortcut === key);
        if (target) {
          e.preventDefault();
          void navigate(target.to);
        }
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [groups, navigate, toggleSidebar]);

  const navHidden = isMobile && !drawerOpen;
  const closeDrawerRef = useRef<HTMLButtonElement>(null);
  const openDrawerRef = useRef<HTMLButtonElement>(null);

  // The drawer behaves like a modal sheet: focus moves in, Escape closes it and returns focus.
  useEffect(() => {
    if (!isMobile || !drawerOpen) return;
    closeDrawerRef.current?.focus();
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setDrawerOpen(false);
        openDrawerRef.current?.focus();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isMobile, drawerOpen]);

  return (
    <LazyMotion features={loadMotionFeatures} strict>
      <MotionConfig reducedMotion="user">
        <Tooltip.Provider delayDuration={250} skipDelayDuration={100}>
          <NewRunProvider>
            <div className="flex min-h-[100dvh] text-text">
              <a
                href="#main"
                className="fixed left-3 top-3 z-50 -translate-y-20 rounded-chip bg-primary-bg px-3 py-2 font-semibold text-primary-fg no-underline focus:translate-y-0"
              >
                Skip to content
              </a>

              {isMobile && drawerOpen ? (
                <div
                  aria-hidden="true"
                  className="fixed inset-0 z-30 bg-scrim backdrop-blur-[2px] animate-[tg-enter_160ms_ease-out]"
                  onClick={() => setDrawerOpen(false)}
                />
              ) : null}

              <nav
                aria-label="Primary"
                inert={navHidden}
                className={[
                  'flex h-[100dvh] shrink-0 flex-col border-r border-hairline-soft',
                  'transition-[width,transform] duration-300 ease-spring',
                  isMobile
                    ? `fixed inset-y-0 left-0 z-40 w-[260px] bg-surface shadow-dialog ${drawerOpen ? 'translate-x-0' : '-translate-x-full'}`
                    : `sticky top-0 bg-[color-mix(in_srgb,var(--tg-surface)_45%,transparent)] ${collapsed ? 'w-[64px]' : 'w-[232px]'}`,
                ].join(' ')}
              >
                <div
                  className={`flex h-14 shrink-0 items-center gap-2.5 ${collapsed ? 'justify-center px-0' : 'px-4'}`}
                >
                  <Logo />
                  {collapsed ? null : (
                    <span className="whitespace-nowrap text-[15px] font-bold tracking-[-0.01em]">
                      TestGrid
                    </span>
                  )}
                  {isMobile ? (
                    <button
                      ref={closeDrawerRef}
                      type="button"
                      aria-label="Close navigation"
                      className={`${iconButton} ml-auto`}
                      onClick={() => setDrawerOpen(false)}
                    >
                      <IconX size={18} stroke={1.75} />
                    </button>
                  ) : null}
                </div>

                <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-3 pb-4 pt-2">
                  <LayoutGroup id="primary-nav">
                    {groups.map((group) => (
                      <div key={group.label} className="flex flex-col gap-0.5">
                        {collapsed ? (
                          <span
                            aria-hidden="true"
                            className="mx-auto mb-1.5 h-px w-6 bg-hairline"
                          />
                        ) : (
                          <span className="px-2.5 pb-1.5 text-label uppercase text-text-muted">
                            {group.label}
                          </span>
                        )}
                        {group.items.map((item) => (
                          <NavItem
                            key={item.key}
                            item={item}
                            collapsed={collapsed}
                            onNavigate={() => setDrawerOpen(false)}
                          />
                        ))}
                      </div>
                    ))}
                  </LayoutGroup>
                </div>

                {isMobile ? null : (
                  <div
                    className={`flex shrink-0 border-t border-hairline-soft p-3 ${collapsed ? 'justify-center' : 'justify-between'}`}
                  >
                    {collapsed ? null : (
                      <span className="flex items-center gap-1.5 self-center whitespace-nowrap px-1 text-body-sm text-text-muted">
                        <kbd className="tg-kbd">[</kbd> to collapse
                      </span>
                    )}
                    <button
                      type="button"
                      aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                      aria-pressed={collapsed}
                      className={iconButton}
                      onClick={toggleSidebar}
                    >
                      <IconLayoutSidebar size={18} stroke={1.75} />
                    </button>
                  </div>
                )}
              </nav>

              <div className="flex min-w-0 flex-1 flex-col">
                {DemoBanner && demo ? (
                  <Suspense fallback={null}>
                    <DemoBanner />
                  </Suspense>
                ) : null}
                <header className="tg-glass sticky top-0 z-20 flex min-h-14 flex-wrap items-center gap-3 border-b border-hairline-soft px-4 py-2 md:px-6">
                  {isMobile ? (
                    <button
                      ref={openDrawerRef}
                      type="button"
                      aria-label="Open navigation"
                      aria-expanded={drawerOpen}
                      className={iconButton}
                      onClick={() => setDrawerOpen(true)}
                    >
                      <IconMenu2 size={20} stroke={1.75} />
                    </button>
                  ) : null}
                  {project ? (
                    <span className="flex min-w-0 items-center gap-2 text-body">
                      <span className="text-text-muted">Project</span>
                      <span
                        aria-hidden="true"
                        className="grid size-6 shrink-0 place-items-center rounded-tag border border-hairline bg-raised font-mono text-[11px] font-semibold uppercase"
                      >
                        {project.name.slice(0, 1)}
                      </span>
                      <span className="truncate font-semibold">{project.name}</span>
                    </span>
                  ) : null}
                  <div className="ml-auto flex items-center gap-2">
                    <button
                      type="button"
                      aria-haspopup="dialog"
                      onClick={() => setPaletteOpen(true)}
                      className="inline-flex h-[34px] items-center gap-2 rounded-chip border border-hairline bg-surface px-2.5 text-body text-text-muted shadow-card transition-colors duration-150 hover:border-hairline-strong hover:text-text sm:w-56"
                    >
                      <IconSearch size={16} stroke={1.75} aria-hidden="true" />
                      {/* Named by its own visible text (WCAG 2.5.3 label in name), not an aria-label. */}
                      <span className="sr-only sm:not-sr-only sm:flex-1 sm:text-left">Search</span>
                      <span className="hidden gap-0.5 sm:flex" aria-hidden="true">
                        <kbd className="tg-kbd">⌘</kbd>
                        <kbd className="tg-kbd">K</kbd>
                      </span>
                    </button>
                    <ThemeToggle />
                    {project ? <NewRunButton /> : null}
                  </div>
                </header>

                <main
                  id="main"
                  ref={mainRef}
                  tabIndex={-1}
                  className="tg-enter mx-auto flex scroll-mt-16 w-full max-w-[1360px] flex-col gap-7 px-4 pb-12 pt-7 outline-none md:px-8"
                >
                  <Outlet />
                </main>
              </div>
            </div>
            {paletteOpen ? (
              <Suspense fallback={null}>
                <CommandPalette
                  open={paletteOpen}
                  onOpenChange={setPaletteOpen}
                  groups={groups}
                  canStartRun={Boolean(project) && !demo}
                  onToggleSidebar={toggleSidebar}
                />
              </Suspense>
            ) : null}
          </NewRunProvider>
        </Tooltip.Provider>
      </MotionConfig>
    </LazyMotion>
  );
}
