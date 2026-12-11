/**
 * Settings › Keyboard shortcuts: each action with its key as Geist's Kbd, a recorder to
 * change it, and Reset to go back to the default. Kept in this browser.
 */
import { useEffect, useState } from 'react';
import { KbdCombo } from '../../ui/geist';
import { SHORTCUTS, comboOf, conflictOf, isDefault, resetAllShortcuts, resetShortcut, setShortcut, shortcutKeys, useShortcutMap, type ShortcutId } from '../../ui/shortcuts';
import { Button, Group, Note, Row } from './parts';

export function ShortcutSettings() {
  useShortcutMap();
  const [recording, setRecording] = useState<ShortcutId | null>(null);
  const [note, setNote] = useState<{ text: string; tone?: 'ok' | 'error' } | null>(null);

  useEffect(() => {
    if (!recording) return;
    const key = (event: KeyboardEvent) => {
      event.preventDefault(); event.stopPropagation();
      if (event.key === 'Escape') { setRecording(null); setNote(null); return; }
      const combo = comboOf(event);
      if (!combo) return;
      const clash = conflictOf(recording, combo);
      if (clash) { setNote({ text: `That key already does “${clash.label}”. Choose another or change that one first.`, tone: 'error' }); return; }
      setShortcut(recording, combo);
      setNote({ text: `Saved for “${SHORTCUTS.find((s) => s.id === recording)!.label}”.`, tone: 'ok' });
      setRecording(null);
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [recording]);

  const groups = [...new Set(SHORTCUTS.map((s) => s.group))];
  return (
    <>
      <p className="text-body-sm-regular text-secondary">
        Shortcuts without ⌘ or Ctrl wait while you type in a field. Choose Change, then press the new key; Escape cancels.
      </p>
      {note && <Note text={note.text} tone={note.tone} />}
      {groups.map((group) => (
        <Group key={group} title={group}>
          {SHORTCUTS.filter((s) => s.group === group).map((s) => (
            <Row key={s.id} label={s.label} help={isDefault(s.id) ? 'Default' : <>Default <KbdCombo combo={s.combo} small /></>}>
              {recording === s.id
                ? <span className="text-caption-sm-regular text-secondary" role="status">Press a key…</span>
                : <KbdCombo combo={shortcutKeys(s.id)!} />}
              <Button className="btd-shortcut-record" aria-pressed={recording === s.id} onClick={() => { setNote(null); setRecording(recording === s.id ? null : s.id); }}>
                {recording === s.id ? 'Cancel' : 'Change'}
              </Button>
              {!isDefault(s.id) && <Button tone="quiet" onClick={() => { resetShortcut(s.id); setNote({ text: 'Back to the default.', tone: 'ok' }); }}>Reset</Button>}
            </Row>
          ))}
        </Group>
      ))}
      <div><Button onClick={() => { resetAllShortcuts(); setRecording(null); setNote({ text: 'Every shortcut is back to its default.', tone: 'ok' }); }}>Reset all to defaults</Button></div>
    </>
  );
}
