/**
 * The one header every page opens with: the page's name, then what is open in it (a date,
 * a range, a project, a settings section), then the page's actions on the right. The
 * workspace has no other title. On a phone the actions move to a second row of their own
 * when they do not fit beside the name, and scroll sideways rather than wrap.
 */
import type { ReactNode } from 'react';

export function PageHeader({ title, context, contextWide, children, className = '' }: { title: string
  /** What is open: plain text, or a control such as the project menu. */
  context?: ReactNode
  /** Show the context only from 1024px, where what it names (the calendar grid) is on screen. */
  contextWide?: boolean; children?: ReactNode; className?: string }) {
  return <header className={`btd-toolbar btd-page-header ${className}`.trim()}>
    <div className="btd-crumbs">
      <h1>{title}</h1>
      {context && <span className="btd-crumb-tail" data-wide={contextWide || undefined}><span aria-hidden className="btd-crumb-slash">/</span><span className="btd-crumb-context">{context}</span></span>}
    </div>
    {children && <div className="btd-page-actions">{children}</div>}
  </header>;
}
