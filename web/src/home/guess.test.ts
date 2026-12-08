import { describe, expect, test } from 'bun:test';
import type { CaptureContext } from '../ui/items/capture';
import { guess } from './guess';

// Synthetic project only; today is Tuesday 2026-12-08.
const ctx: CaptureContext = { today: '2026-12-08', defaultProject: 'p1', states: [], labels: [],
  projects: [{ id: 'p1', identifier: 'BTD', name: 'btd app', color: '#0072f5', archived_on: null }] };

describe('guess', () => {
  test('notes: plain thoughts', () => {
    expect(guess('the onboarding feels slow on phones', ctx).kind).toBe('note');
    expect(guess('', ctx).kind).toBe('note');
    expect(guess('nice talk with sam today', ctx).kind).toBe('note');
  });
  test('tasks: any grammar token, or a leading verb', () => {
    const g = guess('Demo video due: next wednesday !!! #btd', ctx);
    expect(g).toMatchObject({ kind: 'task', capture: { name: 'Demo video', targetDate: '2026-12-16', priority: 'urgent', projectId: 'p1' } });
    expect(guess('buy milk', ctx).kind).toBe('task');
    expect(guess('Call the bank about the card', ctx).kind).toBe('task');
    expect(guess('need to renew passport', ctx).kind).toBe('task');
  });
  test('emails: an address, or a leading email, mail or write to', () => {
    expect(guess('ana@example.com lunch next week?', ctx)).toMatchObject({ kind: 'email', to: 'ana@example.com' });
    expect(guess('email Sam about the invoice', ctx)).toMatchObject({ kind: 'email', to: 'Sam', subject: 'About the invoice' });
    expect(guess('write to Ana Ruiz that the demo moved', ctx)).toMatchObject({ kind: 'email', to: 'Ana Ruiz', subject: 'The demo moved' });
    expect(guess('Mail ops@example.org the logs', ctx)).toMatchObject({ kind: 'email', to: 'ops@example.org' });
  });
  test('an email wins over a task verb, and the capture is always parsed', () => {
    const g = guess('email bob@example.com to fix the build', ctx);
    expect(g.kind).toBe('email');
    expect(g.capture.name).toBe('email bob@example.com to fix the build');
  });
});
