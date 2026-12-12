/**
 * One colour picker for everything btd colours: a Google calendar and a project. A swatch
 * opens a panel of Geist's 700 and 900 marks and a hex field; `reset` adds a way back to a
 * colour btd did not choose (Google's, for a calendar).
 */
import { useEffect, useState } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@makeplane/propel/components/popover';

export const SWATCHES = [
  '#0072f5', '#12a594', '#45a557', '#ffb224', '#ff990a', '#e5484d', '#ea3e83', '#8e4ec6',
  '#52a8ff', '#0ac7b4', '#62c073', '#f2a20d', '#ff6166', '#f75f8f', '#bf7af0', '#8f8f8f',
] as const;
const SWATCH_NAMES = ['Blue', 'Teal', 'Green', 'Amber', 'Orange', 'Red', 'Pink', 'Purple',
  'Sky blue', 'Turquoise', 'Mint', 'Gold', 'Coral', 'Rose', 'Lavender', 'Gray'];
const HEX = /^#[0-9a-f]{6}$/i;

export function ColorPicker({ label, value, onChange, reset, quiet }: { label: string; value: string; onChange: (color: string) => void
  quiet?: boolean; reset?: { label: string; active: boolean; run: () => void } }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  useEffect(() => { setDraft(value); }, [value, open]);
  const pick = (color: string) => { if (color.toLowerCase() !== value.toLowerCase()) onChange(color.toLowerCase()); };
  const commit = () => { const next = draft.trim().startsWith('#') ? draft.trim() : `#${draft.trim()}`; if (HEX.test(next)) pick(next); else setDraft(value); };
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger render={<button type="button" aria-label={label} title={label} className="btd-swatch-button"><span style={{ background: value }} /></button>} />
    <PopoverContent aria-label={quiet ? label : undefined} data-set-color-popup={quiet ? '' : undefined} align="start" sideOffset={6}>
      <div className="btd-color-picker">
        <div role="radiogroup" aria-label={label} className="btd-color-swatches">
          {SWATCHES.map((color, index) => {
            const on = color === value.toLowerCase();
            return <button key={color} type="button" role="radio" aria-checked={on} aria-label={quiet ? SWATCH_NAMES[index] + ' ' + color : color} className="btd-color-swatch" style={quiet ? undefined : { background: color }}
              onClick={() => { pick(color); setOpen(false); }}>{quiet && <span style={{ backgroundColor: color }} />}</button>;
          })}
        </div>
        <div className="btd-color-row">
          <label className="btd-color-hex">Hex
            <input className="btd-field" value={draft} maxLength={7} spellCheck={false} onChange={(e) => setDraft(e.target.value)} onBlur={commit}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); setOpen(false); } }} />
          </label>
          {reset && <button type="button" className="btd-color-reset" disabled={reset.active} onClick={() => { reset.run(); setOpen(false); }}>{reset.label}</button>}
        </div>
      </div>
    </PopoverContent>
  </Popover>;
}
