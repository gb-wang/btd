import { describe, expect, test } from 'bun:test';
// Legacy dueDate instants are read in the account timezone; pin one for the fixtures.
process.env.TZ = 'America/New_York';
import fixtures from '../fixtures/btd/legacy-notes.json';
import { buildManifest, classifyNote, renderManifest, sourceHash, type LegacyNote } from './btdClassifier';

/** A full legacy note from a fixture's partial one. */
export function legacyNote(partial: Partial<LegacyNote> & { id: number }): LegacyNote {
  return {
    portableId: `00000000-0000-4000-8000-${String(partial.id).padStart(12, '0')}`,
    accountId: 1,
    type: 0,
    content: '',
    isArchived: false,
    isRecycle: false,
    isImportant: false,
    dueDate: null,
    completedAt: null,
    createdAt: '2026-10-20T09:00:00.000Z',
    updatedAt: '2026-10-20T09:00:00.000Z',
    tags: [],
    attachmentCount: 0,
    childCount: 0,
    referenceCount: 0,
    doneTransitions: {},
    ...partial,
  };
}

const options = { transferAt: fixtures.transferAt };

describe('btd classifier fixtures', () => {
  for (const { note, expect: want } of fixtures.notes) {
    test(`note ${note.id}: ${want.decision}${'reason' in want ? ` (${want.reason})` : ''}`, () => {
      const entry = classifyNote(legacyNote(note as Partial<LegacyNote> & { id: number }), options);
      for (const [key, value] of Object.entries(want)) {
        if (key === 'decision' || key === 'reason' || key === 'blocking') expect(entry[key]).toBe(value as never);
        else if (key === 'flag') expect(entry.flags).toContain(value as string);
        else if (key.startsWith('provenance.')) expect(entry.provenance[key.slice(11) as keyof typeof entry.provenance]).toBe(value as string);
        else expect(entry.after?.[key as keyof NonNullable<typeof entry.after>]).toEqual(value as never);
      }
    });
  }
});

describe('btd classifier rules', () => {
  test('recordedAt is the creation time to the second', () => {
    const entry = classifyNote(legacyNote({ id: 1, content: '- [ ] A', createdAt: '2026-10-20T09:14:03.000Z' }), options);
    expect(entry.after?.recordedAt).toBe('2026-10-20T09:14:03.000Z');
  });

  test('a purged note never carries converted fields', () => {
    const entry = classifyNote(legacyNote({ id: 5, content: '- [ ] A\n- [ ] B' }), options);
    expect(entry.after).toBeNull();
    expect(entry.relations.disposition).toBe('purged-with-note');
  });

  test('any change to the source row changes its hash', () => {
    const a = legacyNote({ id: 1, content: '- [ ] A' });
    expect(sourceHash(a)).toBe(sourceHash({ ...a }));
    expect(sourceHash(a)).not.toBe(sourceHash({ ...a, content: '- [ ] A ' }));
    expect(sourceHash(a)).not.toBe(sourceHash({ ...a, isRecycle: true }));
  });

  test('the manifest accounts for every note and renders without content beyond first lines', () => {
    const notes = fixtures.notes.map((f) => legacyNote(f.note as Partial<LegacyNote> & { id: number }));
    const manifest = buildManifest(notes, { ...options, source: 'fixtures', timezone: 'America/New_York', generatedAt: '2026-11-02T09:00:00.000Z' });
    const t = manifest.totals;
    expect(t.total).toBe(notes.length);
    expect(t.convert + t['convert-archived'] + t.purge).toBe(t.total);
    expect(manifest.entries.map((e) => e.id)).toEqual(notes.map((n) => n.id).sort((a, b) => a - b));
    const report = renderManifest(manifest);
    expect(report).toContain('Nothing has been changed.');
    expect(report).not.toContain('Page 12, questions');
  });
});
