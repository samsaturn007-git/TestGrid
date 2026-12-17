import type { ReactNode } from 'react';

/** Page heading plus the document title (React 19 hoists <title> into <head>). */
export function Page({
  title,
  description,
  actions,
  children,
}: {
  title: string;
  description?: ReactNode;
  /** Page-level controls, aligned with the heading on wide screens. */
  actions?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <>
      <title>{`${title} · TestGrid`}</title>
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="flex min-w-0 flex-col gap-1.5">
          <h1 className="text-[26px] font-semibold leading-8 tracking-[-0.02em]">{title}</h1>
          {description ? <div className="text-body text-text-muted">{description}</div> : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
      {children}
    </>
  );
}
