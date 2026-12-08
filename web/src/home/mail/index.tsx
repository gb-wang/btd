/**
 * MailReader (card 37): the full reader and composer for the new shell, as the Mail page renders them (runs 9
 * and 10): HTML body, files in and out, reply, reply all and forward with rich text, signature, suggestions,
 * send later and undo send, snooze, set aside, deadline, labels, block, archive and z undo. It mounts
 * ui/mail/MailPage in reader mode, so the two never drift apart.
 */
import { useEffect, useState } from 'react';
import { MailPage } from '../../ui/mail/MailPage';
import { pageData, useFeed } from '../pages/data';

export function MailReader({ threadId, onClose, onLeft }: { threadId: string; onClose: () => void; onLeft?: (text: string, undo: () => Promise<unknown>) => void }) {
  const { store, items } = pageData();
  const feed = useFeed();
  // Card 47: After archiving = next moves the reader to the next thread in place.
  const [id, setId] = useState(threadId);
  useEffect(() => setId(threadId), [threadId]);
  return (
    <section className="reader" data-reader={threadId} aria-label="Mail thread">
      <MailPage reader store={store} items={items} feed={feed} open={id} onOpen={(next) => { if (next) setId(next); else onClose(); }} onLeft={onLeft} />
    </section>
  );
}
