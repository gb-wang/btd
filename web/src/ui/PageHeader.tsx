/**
 * The one header every page opens with: the page's name, then what is open in it (a date,
 * a range, a project, a settings section), then the page's actions on the right. The
 * workspace has no other title. On a phone the actions move to a second row of their own
 * when they do not fit beside the name, and scroll sideways rather than wrap.
 */
import { useRef, type ReactNode } from 'react';
import { useDirection, useEnter } from './primitives';

/**
 * A header context that pages through time (a month, a week, a day): when it changes, the new
 * text slides in from the side the page came from. `order` sorts the values, as an ISO day does.
 */
export function Roll({ order, children }: { order: string; children: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEnter(ref, children, useDirection(order), 10);
  return <span ref={ref} className="btd-roll">{children}</span>;
}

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
