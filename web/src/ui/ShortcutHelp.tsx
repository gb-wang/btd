/**
 * The keyboard shortcuts at a glance (?), grouped as Settings › Keyboard shortcuts groups them,
 * with the person's own keys. Change them there.
 */
import { Dialog, DialogContent } from '@makeplane/propel/components/dialog';
import { KbdCombo } from './geist';
import { SHORTCUTS, shortcutKeys, useShortcutMap } from './shortcuts';

export function ShortcutHelp({ onClose }: { onClose: () => void }) {
  useShortcutMap();
  const groups = [...new Set(SHORTCUTS.map((s) => s.group))];
  return (
    <Dialog open onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent size="lg" aria-label="Keyboard shortcuts">
        <div className="btd-shortcut-help">
          <h2 className="text-h5-semibold text-primary">Keyboard shortcuts</h2>
          <div className="btd-shortcut-help-groups">
            {groups.map((group) => (
              <section key={group} aria-label={group}>
                <h3 className="text-caption-sm-medium text-tertiary">{group}</h3>
                <ul>{SHORTCUTS.filter((s) => s.group === group).map((s) => (
                  <li key={s.id}><span>{s.label}</span><KbdCombo combo={shortcutKeys(s.id)!} small /></li>))}</ul>
              </section>
            ))}
          </div>
          <p className="text-caption-sm-regular text-tertiary">Keys without ⌘ wait while you type. <a className="btd-aside-link" href="?settings=general&section=shortcuts#settings" onClick={onClose}>Change them in Settings</a></p>
        </div>
      </DialogContent>
    </Dialog>
  );
}
