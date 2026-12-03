// `--drill <id|all> --repeat <n>` (PRD-10 FR-4). Pure, so it has a direct test.

export interface Args {
  drills: string[];
  repeat: number;
  list: boolean;
}

export function parseArgs(argv: string[], known: readonly string[]): Args {
  let drill = 'all';
  let repeat = 10;
  let list = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--list') list = true;
    else if (a === '--drill') drill = argv[++i] ?? '';
    else if (a === '--repeat') repeat = Number(argv[++i]);
    else throw new Error(`unknown argument: ${a}`);
  }
  if (!Number.isInteger(repeat) || repeat < 1 || repeat > 100) {
    throw new Error('--repeat must be a whole number from 1 to 100');
  }
  // `d07` or the full id `d07-zombie-worker` both name a drill.
  const drills =
    drill === 'all' ? [...known] : known.filter((id) => id === drill || id.startsWith(`${drill}-`));
  if (drills.length !== 1 && drill !== 'all') {
    throw new Error(`unknown drill "${drill}"; known: ${known.join(', ')}`);
  }
  return { drills, repeat, list };
}
