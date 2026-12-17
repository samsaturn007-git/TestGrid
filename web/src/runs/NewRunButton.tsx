import { IconPlus } from '@tabler/icons-react';
import { primaryButton } from '../components/buttons.ts';
import { useNewRun } from './newRunContext.ts';
import { isDemo } from '../demo/mode.ts';

export function NewRunButton() {
  const { openNewRun } = useNewRun();
  // PRD-12 FR-8: the static demo has no backend; nothing can be started.
  if (isDemo()) return null;
  return (
    <button
      type="button"
      className={primaryButton}
      aria-haspopup="dialog"
      onClick={() => openNewRun()}
    >
      <IconPlus size={15} stroke={2.25} aria-hidden="true" />
      New run
    </button>
  );
}
