/**
 * Stand-in for card 37's MailReader (builder-3), so card 36 can open a thread in place. Card 37's file
 * replaces this one whole at merge; only the signature below is shared.
 */
export function MailReader({ threadId, onClose }: { threadId: string; onClose: () => void }) {
  return (
    <section className="reader" data-reader={threadId} aria-label="Mail thread">
      <button type="button" className="btn ghost" onClick={onClose}>Back <span className="kbd">Esc</span></button>
    </section>
  );
}
