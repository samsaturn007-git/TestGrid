// Literal class strings, so Tailwind's scanner sees every one.
const base =
  'inline-flex h-[34px] shrink-0 select-none items-center justify-center gap-2 rounded-chip border px-3.5 text-body font-medium no-underline transition-[background-color,border-color,color,opacity,transform,box-shadow] duration-150 ease-out active:scale-[0.97] disabled:cursor-not-allowed disabled:active:scale-100 aria-disabled:cursor-not-allowed';

export const primaryButton = `${base} border-primary-bg bg-primary-bg font-semibold text-primary-fg shadow-raised hover:opacity-90 aria-busy:opacity-80`;
export const secondaryButton = `${base} border-hairline-strong bg-raised text-text shadow-card hover:border-text-muted hover:bg-overlay disabled:text-text-muted`;
export const ghostButton = `${base} border-transparent bg-transparent text-text-secondary hover:bg-raised hover:text-text`;
export const iconButton =
  'inline-flex size-[30px] items-center justify-center rounded-chip border border-transparent text-text-secondary transition-[background-color,border-color,color,transform] duration-150 ease-out hover:border-hairline-strong hover:bg-raised hover:text-text active:scale-95';
