import { IconMoon, IconSun } from '@tabler/icons-react';
import { useSyncExternalStore } from 'react';
import { iconButton } from '../components/buttons.ts';
import { effectiveTheme, subscribeTheme, toggleTheme } from './theme.ts';

export function useTheme() {
  return useSyncExternalStore(subscribeTheme, effectiveTheme, () => 'dark' as const);
}

export function ThemeToggle() {
  const theme = useTheme();
  const next = theme === 'dark' ? 'light' : 'dark';

  return (
    <button
      type="button"
      aria-label={`Switch to ${next} theme`}
      onClick={toggleTheme}
      className={`${iconButton} size-[34px]`}
    >
      {/* key remounts the glyph so the swap plays a small pop instead of a hard cut. */}
      <span key={theme} className="inline-flex animate-[tg-pop_220ms_var(--tg-ease-spring)]">
        {theme === 'dark' ? (
          <IconMoon size={17} stroke={1.75} />
        ) : (
          <IconSun size={17} stroke={1.75} />
        )}
      </span>
    </button>
  );
}
