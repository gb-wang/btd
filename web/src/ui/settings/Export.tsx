/**
 * Settings › General › Export data. Downloads everything the account keeps as one zip from
 * GET /api/v1/export (server/src/exportData.ts), which a full access session may fetch.
 */
import { useState } from 'react';
import type { Store } from '../../store';
import { Button, Group, Note, Row, message } from './parts';

export function ExportSettings({ store }: { store: Store }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setBusy(true); setError(null);
    try {
      const { blob, filename } = await store.api.exportData();
      const url = URL.createObjectURL(blob);
      const link = Object.assign(document.createElement('a'), { href: url, download: filename });
      document.body.append(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) { setError(message(e)); } finally { setBusy(false); }
  };
  return <Group title="Export data">
    <Row label="Export everything" help="Downloads every btd table as JSON in one zip. Passwords, sessions and access tokens are left out.">
      <Button tone="primary" busy={busy} onClick={run}>Export everything</Button>
      <Note text={error} tone="error" />
    </Row>
  </Group>;
}
