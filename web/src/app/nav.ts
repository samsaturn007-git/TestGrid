import {
  IconBan,
  IconBolt,
  IconBug,
  IconChartBar,
  IconLayoutGrid,
  IconPhotoScan,
  IconPlayerPlay,
  IconServer2,
  IconShieldCheck,
  IconSparkles,
  IconStack2,
  type Icon,
} from '@tabler/icons-react';

export interface NavEntry {
  key: string;
  label: string;
  to: string;
  icon: Icon;
  /** Second key of the `g` then key shortcut, when it has one. */
  shortcut?: string;
}

export interface NavGroup {
  label: string;
  items: NavEntry[];
}

export interface NavContext {
  projectId: string | undefined;
  demo: boolean;
  chaos: boolean;
}

/** The one list of pages: the sidebar, the command palette and the `g` shortcuts all read it. */
export function navGroups({ projectId, demo, chaos }: NavContext): NavGroup[] {
  const inProject = (path: string) => (projectId ? `/projects/${projectId}/${path}` : `/${path}`);
  const groups: NavGroup[] = [
    {
      label: 'Monitor',
      items: [
        { key: 'overview', label: 'Overview', to: '/', icon: IconLayoutGrid, shortcut: 'o' },
        { key: 'runs', label: 'Runs', to: '/runs', icon: IconPlayerPlay, shortcut: 'r' },
        {
          key: 'suites',
          label: 'Suites',
          to: inProject('suites'),
          icon: IconStack2,
          shortcut: 's',
        },
        { key: 'failures', label: 'Failures', to: '/failures', icon: IconBug, shortcut: 'f' },
      ],
    },
    {
      label: 'Quality',
      items: [
        {
          key: 'visual',
          label: 'Visual review',
          to: '/visual',
          icon: IconPhotoScan,
          shortcut: 'v',
        },
        {
          key: 'policy',
          label: 'Quality policy',
          to: inProject('policy'),
          icon: IconShieldCheck,
          shortcut: 'p',
        },
        {
          key: 'quarantines',
          label: 'Quarantines',
          to: '/quarantines',
          icon: IconBan,
          shortcut: 'q',
        },
        // PRD-15: the static demo has no backend to explain with.
        ...(demo
          ? []
          : [
              {
                key: 'explainer',
                label: 'AI explainer',
                to: inProject('explainer'),
                icon: IconSparkles,
              },
            ]),
      ],
    },
    {
      label: 'Infrastructure',
      items: [
        { key: 'workers', label: 'Workers', to: '/workers', icon: IconServer2, shortcut: 'w' },
        {
          key: 'benchmarks',
          label: 'Benchmarks',
          to: '/benchmarks',
          icon: IconChartBar,
          shortcut: 'b',
        },
        // PRD-10: only where the chaos reports are served (local profile, chaos enabled).
        ...(chaos ? [{ key: 'chaos', label: 'Chaos', to: '/chaos', icon: IconBolt }] : []),
      ],
    },
  ];
  return groups;
}

/** True when a key press belongs to a text field, so shortcuts never steal typing. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target.tagName === 'INPUT' ||
    target.tagName === 'TEXTAREA' ||
    target.tagName === 'SELECT'
  );
}
