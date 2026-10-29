/** Real iOS UI with a disposable synthetic server and iPhone simulator. Never uses production. */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
const root = resolve(import.meta.dir, '..');
const folder = await mkdtemp(join(tmpdir(), 'btd-ios-http-'));
async function command(args: string[], inherit = false) {
  const child = Bun.spawn(args, {cwd:root,stdout:inherit?'inherit':'pipe',stderr:'inherit'});
  const output = inherit ? '' : await new Response(child.stdout).text();
  if (await child.exited) throw new Error(`Command failed: ${args[0]}`);
  return output.trim();
}
const device = await command(['xcrun','simctl','create','btd iPhone 15 Pro integration','com.apple.CoreSimulator.SimDeviceType.iPhone-15-Pro','com.apple.CoreSimulator.SimRuntime.iOS-26-5']);
const launchServer = (port = '0') => Bun.spawn([process.execPath,'server/src/index.ts'], {cwd:root,
  env:{...process.env,BTD_LOCAL_DEMO:'1',BTD_LOCAL_DATABASE:join(folder,'server.sqlite'),PORT:port},stdout:'pipe',stderr:'inherit'});
let server: ReturnType<typeof launchServer> | undefined = launchServer();
async function serverReady(process: ReturnType<typeof launchServer>) {
  const reader = process.stdout.getReader(); let output = '', endpoint: string | undefined;
  const timer = setTimeout(() => process.kill(),15000);
  try {
    while (!endpoint) {
      const chunk = await reader.read(); if (chunk.done) throw new Error('Synthetic server did not start');
      output += new TextDecoder().decode(chunk.value); endpoint = /http:\/\/127\.0\.0\.1:\d+/.exec(output)?.[0];
    }
    return endpoint;
  } finally {clearTimeout(timer);reader.releaseLock();}
}
try {
  const endpoint = await serverReady(server);
  await command(['xcodegen','generate','--spec','app/project.yml'],true);
  const child = Bun.spawn(['xcodebuild','-project','app/btd.xcodeproj','-scheme','btd','-configuration','Debug',
    '-destination',`platform=iOS Simulator,id=${device}`,'-derivedDataPath','app/iOS/build',
    '-clonedSourcePackagesDirPath','app/Mac/build/SourcePackages','-disableAutomaticPackageResolution',
    'CODE_SIGNING_ALLOWED=YES','CODE_SIGN_IDENTITY=-',`BTD_TEST_SERVER_URL=${endpoint}`,'test'],{cwd:root,stdout:'pipe',stderr:'inherit'});
  const sink = Bun.stdout.writer();
  const reader = child.stdout.getReader(); let log = '', offline = false, restored = false;
  while (true) {
    const chunk = await reader.read(); if (chunk.done) break;
    sink.write(chunk.value); await sink.flush();
    log = (log + new TextDecoder().decode(chunk.value)).slice(-10000);
    if (!offline && log.includes('BTD_IOS_TAKE_OFFLINE')) {
      offline = true; server?.kill(); await server?.exited; server = undefined;
    }
    if (!restored && log.includes('BTD_IOS_RESTORE_SERVER')) {
      restored = true; server = launchServer(new URL(endpoint).port); await serverReady(server);
    }
  }
  reader.releaseLock();
  if (await child.exited) throw new Error('iOS UI tests failed');
  if (!offline || !restored) throw new Error('Offline/reconnect handshake was not exercised');
  const login = await fetch(endpoint+'/api/v1/user/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'synthetic-owner',password:'synthetic-password'})}).then(r=>r.json());
  for (let attempt = 0; attempt < 30; attempt++) {
    const snapshot = await fetch(endpoint+'/api/v1/btd/tasks',{headers:{Authorization:`Bearer ${login.token}`}}).then(r=>r.json());
    const names = ['Persisted iPhone fixture','Queued offline iPhone fixture'];
    if (names.every(name => snapshot.tasks.filter((t:{title:string;priorityScore?:number})=>t.title===name && typeof t.priorityScore==='number').length===1)) {
      console.log('iOS online/offline tasks and hidden priorities independently verified through HTTP.'); break;
    }
    if (attempt === 29) throw new Error('iOS queued task or priority did not reach synthetic server exactly once');
    await Bun.sleep(500);
  }
} finally {
  if (server) {server.kill();await server.exited;}
  await command(['xcrun','simctl','shutdown',device]).catch(()=>{});
  await command(['xcrun','simctl','delete',device]).catch(()=>{});
  await rm(folder,{recursive:true,force:true});
}
