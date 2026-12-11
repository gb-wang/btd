import { useEffect, useRef } from 'react';
import '../pages/pages.css';
import '../pages/calendar.css';
import { CalendarPage } from '../pages/CalendarPage';
import { useFeed } from '../pages/data';
import { useToast } from '../pages/parts';
import { TaskPane } from '../pages/task/TaskPane';

export function CalendarSlot() {
  const id = location.hash.match(/^#\/?calendar\/([^/]+)$/)?.[1];
  const feed = useFeed();
  const found = feed?.items.some(item => item.id === id);
  const dialog = useRef<HTMLDialogElement>(null);
  const { act, toast } = useToast();
  useEffect(() => {
    if (!id || !feed) return;
    if (!found) {
      location.replace('#calendar');
      void act('Task unavailable.', async () => {});
      return;
    }
    const el = dialog.current;
    el?.showModal();
    return () => el?.close();
  }, [id, found, !!feed, act]);
  return <><CalendarPage />{id && found && <dialog className="calendar-task" aria-label="Calendar task" ref={dialog}
    onCancel={event => { event.preventDefault(); location.hash = 'calendar'; }}>
    <TaskPane key={id} id={id} feed={feed} act={act} returnTo="calendar" hidePending={() => {}} />
  </dialog>}{toast}</>;
}
