/**
 * A synthetic Hermes over HTTP, for checking the Agents panel in a browser without the
 * owner's Hermes: the API server on one port and the dashboard on another, both backed by
 * server/src/agents/synthetic.ts. Point a local btd at it:
 *
 *   bun scripts/synthetic-hermes.ts            # 18642 (API) and 19119 (dashboard)
 *   HERMES_API_URL=http://127.0.0.1:18642 HERMES_DASHBOARD_URL=http://127.0.0.1:19119 \
 *   HERMES_API_KEY=synthetic-default-key-0001 HERMES_API_KEY_REDAR=synthetic-redar-key-0002 \
 *   HERMES_DASHBOARD_SESSION_TOKEN=synthetic-dashboard-token-0003 HERMES_MEDIA_ROOTS=/home/synthetic/.hermes \
 *   BTD_LOCAL_DEMO=1 BTD_LOCAL_DATABASE=.btd-local/server.sqlite PORT=3000 bun run server/src/index.ts
 */
import { syntheticHermes } from '../server/src/agents/synthetic';

const hermes = syntheticHermes();
const apiPort = Number(process.env.SYNTHETIC_HERMES_API_PORT ?? 18642);
const dashboardPort = Number(process.env.SYNTHETIC_HERMES_DASHBOARD_PORT ?? 19119);
// The transport tells the two surfaces apart by port 8642 and 9119; map each listener onto them.
const serve = (port: number, upstreamPort: number) => Bun.serve({ hostname: '127.0.0.1', port, async fetch(request) {
  const url = new URL(request.url); url.hostname = '127.0.0.1'; url.port = String(upstreamPort);
  const body = request.method === 'GET' || request.method === 'HEAD' ? undefined : await request.text();
  return hermes.transport(url.toString(), { method: request.method, headers: request.headers, body });
} });
serve(apiPort, 8642); serve(dashboardPort, 9119);
console.log(`synthetic Hermes API http://127.0.0.1:${apiPort} · dashboard http://127.0.0.1:${dashboardPort}`);
console.log('keys: default synthetic-default-key-0001 · redar synthetic-redar-key-0002 · dashboard synthetic-dashboard-token-0003');
