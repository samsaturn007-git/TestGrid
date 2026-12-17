import {
  IconArrowRight,
  IconContrast2,
  IconLayoutSidebar,
  IconPlus,
  IconSearch,
} from '@tabler/icons-react';
import { Command } from 'cmdk';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { useRecentRuns } from '../api/queries.ts';
import { StatusBadge } from '../components/StatusBadge.tsx';
import { useNewRun } from '../runs/newRunContext.ts';
import type { NavGroup } from './nav.ts';
import { toggleTheme } from './theme.ts';

const itemClass =
  'group flex h-10 cursor-pointer select-none items-center gap-3 rounded-card px-3 text-body text-text-secondary data-[selected=true]:bg-raised data-[selected=true]:text-text';
const headingClass =
  '[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pb-1.5 [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:text-label [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:text-text-muted';

/**
 * ⌘K / Ctrl+K: jump to any page or recent run, or run a shell action, from the keyboard. Built on
 * cmdk (Radix Dialog underneath), so focus is trapped and Escape closes it.
 */
export function CommandPalette({
  open,
  onOpenChange,
  groups,
  canStartRun,
  onToggleSidebar,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  groups: NavGroup[];
  canStartRun: boolean;
  onToggleSidebar: () => void;
}) {
  const navigate = useNavigate();
  const { openNewRun } = useNewRun();

  function run(action: () => void) {
    onOpenChange(false);
    action();
  }

  return (
    <Command.Dialog
      open={open}
      onOpenChange={onOpenChange}
      label="Command palette"
      loop
      overlayClassName="fixed inset-0 z-50 bg-scrim backdrop-blur-[2px] animate-[tg-enter_160ms_ease-out]"
      contentClassName="fixed left-1/2 top-[14vh] z-50 w-[min(640px,calc(100vw-32px))] -translate-x-1/2 overflow-hidden rounded-dialog border border-hairline-strong bg-overlay shadow-dialog animate-[tg-pop_200ms_var(--tg-ease-spring)]"
    >
      <div className="flex items-center gap-3 border-b border-hairline px-4">
        <IconSearch
          size={18}
          stroke={1.75}
          className="shrink-0 text-text-muted"
          aria-hidden="true"
        />
        <Command.Input
          placeholder="Search pages, recent runs and actions…"
          className="h-14 w-full border-0 bg-transparent text-[15px] text-text placeholder:text-text-muted focus-visible:shadow-none focus-visible:outline-none"
        />
        <kbd className="tg-kbd">Esc</kbd>
      </div>
      <Command.List className={`max-h-[min(440px,60vh)] overflow-y-auto p-2 ${headingClass}`}>
        <Command.Empty className="px-3 py-10 text-center text-body text-text-muted">
          Nothing matches that search.
        </Command.Empty>

        {groups.map((group) => (
          <Command.Group key={group.label} heading={group.label}>
            {group.items.map((item) => (
              <Command.Item
                key={item.key}
                value={`page ${item.label}`}
                keywords={[group.label]}
                className={itemClass}
                onSelect={() => run(() => void navigate(item.to))}
              >
                <item.icon size={18} stroke={1.75} aria-hidden="true" />
                <span className="flex-1">{item.label}</span>
                {item.shortcut ? (
                  <span className="flex gap-1" aria-hidden="true">
                    <kbd className="tg-kbd">G</kbd>
                    <kbd className="tg-kbd">{item.shortcut.toUpperCase()}</kbd>
                  </span>
                ) : null}
              </Command.Item>
            ))}
          </Command.Group>
        ))}

        <RecentRunsGroup onPick={(id) => run(() => void navigate(`/runs/${id}`))} />

        <Command.Group heading="Actions">
          {canStartRun ? (
            <Action
              icon={<IconPlus size={18} stroke={1.75} />}
              label="Start a new run"
              onSelect={() => run(() => openNewRun())}
            />
          ) : null}
          <Action
            icon={<IconContrast2 size={18} stroke={1.75} />}
            label="Switch light or dark theme"
            onSelect={() => run(toggleTheme)}
          />
          <Action
            icon={<IconLayoutSidebar size={18} stroke={1.75} />}
            label="Collapse or expand the sidebar"
            hint="["
            onSelect={() => run(onToggleSidebar)}
          />
        </Command.Group>
      </Command.List>
      <div className="flex items-center gap-4 border-t border-hairline px-4 py-2.5 text-body-sm text-text-muted">
        <span className="flex items-center gap-1.5">
          <kbd className="tg-kbd">↑</kbd>
          <kbd className="tg-kbd">↓</kbd> to move
        </span>
        <span className="flex items-center gap-1.5">
          <kbd className="tg-kbd">↵</kbd> to open
        </span>
      </div>
    </Command.Dialog>
  );
}

function Action({
  icon,
  label,
  hint,
  onSelect,
}: {
  icon: ReactNode;
  label: string;
  hint?: string;
  onSelect: () => void;
}) {
  return (
    <Command.Item value={`action ${label}`} className={itemClass} onSelect={onSelect}>
      <span aria-hidden="true" className="inline-flex">
        {icon}
      </span>
      <span className="flex-1">{label}</span>
      {hint ? (
        <kbd className="tg-kbd" aria-hidden="true">
          {hint}
        </kbd>
      ) : null}
    </Command.Item>
  );
}

/** Mounted only while the palette is open, so closed palettes never poll the API. */
function RecentRunsGroup({ onPick }: { onPick: (runId: string) => void }) {
  const recent = useRecentRuns(8);
  const runs = recent.data?.items ?? [];
  if (runs.length === 0) return null;
  return (
    <Command.Group heading="Recent runs">
      {runs.map((run) => (
        <Command.Item
          key={run.id}
          value={`run ${run.suiteKey} ${run.id} ${run.status} ${run.source?.branch ?? ''}`}
          className={itemClass}
          onSelect={() => onPick(run.id)}
        >
          <StatusBadge kind="run" status={run.status} size="dense" animate={false} />
          <span className="flex min-w-0 flex-1 items-baseline gap-2">
            <span className="truncate font-mono text-mono text-text">{run.suiteKey}</span>
            <span className="font-mono text-mono-sm text-text-muted">#{run.id.slice(0, 8)}</span>
          </span>
          <IconArrowRight
            size={16}
            aria-hidden="true"
            className="opacity-0 transition-opacity group-data-[selected=true]:opacity-100"
          />
        </Command.Item>
      ))}
    </Command.Group>
  );
}
