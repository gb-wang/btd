import { expect, test } from 'bun:test';
import { mkdtemp, mkdir, writeFile, symlink, readlink, readFile, rm, stat, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

// Synthetic only: temp dirs, a git repo made here, stub tools. No network, never production.
const agent = resolve(import.meta.dir, '../../scripts/deploy/agent-deploy.sh');
const runner = resolve(import.meta.dir, '../../scripts/agent-deploy-remote.sh');
const activate = resolve(import.meta.dir, '../../scripts/deploy/activate.sh');

async function sh(cmd: string[], opts: { cwd?: string; env?: Record<string, string>; stdin?: Blob | string } = {}) {
  const child = Bun.spawn(cmd, {
    cwd: opts.cwd, env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', ...opts.env },
    stdin: opts.stdin === undefined ? 'ignore' : typeof opts.stdin === 'string' ? new Blob([opts.stdin]) : opts.stdin,
    stdout: 'pipe', stderr: 'pipe',
  });
  const code = await child.exited;
  return { code, out: await new Response(child.stdout).text(), err: await new Response(child.stderr).text() };
}
const git = (cwd: string, ...args: string[]) =>
  sh(['git', '-c', 'user.email=t@example.invalid', '-c', 'user.name=t', '-c', 'init.defaultBranch=main', ...args], { cwd });

async function repo(root: string) {
  const dir = join(root, 'src');
  await mkdir(join(dir, 'scripts/deploy'), { recursive: true });
  await writeFile(join(dir, 'README'), 'synthetic\n');
  await writeFile(join(dir, 'scripts/deploy/activate.sh'), await readFile(activate));
  await git(dir, 'init', '-q');
  await git(dir, 'add', '.');
  await git(dir, 'commit', '-qm', 'one');
  const first = (await git(dir, 'rev-parse', 'HEAD')).out.trim();
  await writeFile(join(dir, 'README'), 'synthetic 2\n');
  await git(dir, 'commit', '-qam', 'two');
  const second = (await git(dir, 'rev-parse', 'HEAD')).out.trim();
  await git(dir, 'bundle', 'create', '-q', join(root, 'good.bundle'), 'main');
  return { dir, first, second };
}

async function setup(health: 'healthy' | 'unhealthy') {
  const root = await mkdtemp(join(tmpdir(), 'btd-agent-deploy-'));
  const base = join(root, 'base');
  const bin = join(base, 'bin');
  await mkdir(join(base, 'releases'), { recursive: true });
  await mkdir(bin);
  const src = await repo(root);
  // The live release is a real checkout at `first`, so the ancestry guard has a revision to check.
  await git(root, 'clone', '-q', src.dir, join(base, 'releases', 'old'));
  await git(join(base, 'releases', 'old'), 'checkout', '-q', '--detach', src.first);
  await symlink(join(base, 'releases', 'old'), join(base, 'current'));
  // sshd runs the forced command in the user's home, which is not a git repo (receipt S5).
  const plain = join(root, 'plain'); await mkdir(plain);
  const tools: Record<string, string> = {
    sudo: '#!/bin/sh\n[ "$1" = -n ] && shift\nexec "$@"\n',
    systemctl: '#!/bin/sh\necho "systemctl $*" >> "$BTD_AGENT_BASE/calls"\nexit 0\n',
    // Healthy only for the release being activated, so the "already serves" check stays false.
    curl: health === 'healthy'
      ? '#!/bin/sh\nr=$(basename "$(dirname "$(readlink "$BTD_AGENT_BASE/current")")")\nprintf \'{"ok":true,"build":{"revision":"%s","dirty":false}}\' "$r"\n'
      : '#!/bin/sh\nprintf \'{"ok":false}\'\n',
    sleep: '#!/bin/sh\nexit 0\n',
  };
  // bun -e stub: accept JSON with ok:true whose revision equals $3 (the expected revision).
  tools.bun = '#!/bin/sh\necho "bun $*" >> "$BTD_AGENT_BASE/calls"\nif [ "$1" = -e ]; then in=$(cat); case "$in" in *\'"ok":true\'*"\\"$3\\""*) exit 0;; *) exit 1;; esac; fi\nexit 0\n';
  for (const [name, text] of Object.entries(tools)) await writeFile(join(bin, name), text, { mode: 0o700 });
  return { root, base, plain, ...src, env: { BTD_AGENT_BASE: base, SSH_CLIENT: '192.0.2.1 5555 22' } };
}

const incomingEmpty = async (base: string) => (await readdir(join(base, 'incoming'))).length === 0;
const log = (base: string) => readFile(join(base, 'logs', 'agent-deploy.log'), 'utf8').catch(() => '');

test('refuses every malformed command, runs nothing, logs refused', async () => {
  const { root, base, env, plain } = await setup('healthy');
  try {
    const sha = 'a'.repeat(40);
    const bad = ['', 'reboot', 'status now', 'deploy', 'deploy abc123', 'deploy ' + 'A'.repeat(40), 'deploy ' + sha + ' x',
      'deploy ' + sha + ';id', 'deploy $(id)', 'status\nid', 'deploy ' + sha + '\n', 'deploy  ' + sha];
    for (const cmd of bad) {
      const r = await sh(['sh', agent], { cwd: plain, env: { ...env, SSH_ORIGINAL_COMMAND: cmd }, stdin: 'x' });
      expect(r.code, JSON.stringify(cmd)).toBe(2);
      expect(r.err).toContain('agent-deploy: refused');
    }
    expect(existsSync(join(base, 'calls'))).toBe(false);
    const lines = (await log(base)).trim().split('\n');
    expect(lines.length).toBe(bad.length);
    for (const l of lines) expect(l).toMatch(/192\.0\.2\.1 .* refused 2$/);
    expect(await readlink(join(base, 'current'))).toBe(join(base, 'releases', 'old'));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('refuses a bundle whose main is not the sha', async () => {
  const { root, base, env, plain, first } = await setup('healthy');
  try {
    const r = await sh(['sh', agent], { cwd: plain, env: { ...env, SSH_ORIGINAL_COMMAND: 'deploy ' + first }, stdin: Bun.file(join(root, 'good.bundle')) });
    expect(r.code).toBe(2);
    expect(existsSync(join(base, 'releases', first))).toBe(false);
    expect(await readlink(join(base, 'current'))).toBe(join(base, 'releases', 'old'));
    expect(await log(base)).toContain(' refused 2');
    expect(await incomingEmpty(base)).toBe(true);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('good deploy from a non repo cwd activates releases/<sha>/app and logs ok; status prints it', async () => {
  const { root, base, env, plain, second } = await setup('healthy');
  try {
    const r = await sh(['sh', agent], { cwd: plain, env: { ...env, SSH_ORIGINAL_COMMAND: 'deploy ' + second }, stdin: Bun.file(join(root, 'good.bundle')) });
    expect(r.code, r.err + r.out).toBe(0);
    const app = join(base, 'releases', second, 'app');
    expect(await readlink(join(base, 'current'))).toBe(app);
    expect(((await stat(join(base, 'releases', second))).mode & 0o777)).toBe(0o700);
    expect((await git(app, 'rev-parse', 'HEAD')).out.trim()).toBe(second);
    const calls = await readFile(join(base, 'calls'), 'utf8');
    for (const c of ['bun install --frozen-lockfile', 'bun run test', 'bun run typecheck', 'bun run web:build', 'systemctl restart btd.service']) expect(calls).toContain(c);
    expect(await log(base)).toMatch(/deploy [0-9a-f]{40} ok 0\n$/);
    expect(await incomingEmpty(base)).toBe(true);
    expect(existsSync(join(base, 'releases', 'old'))).toBe(true);
    const s = await sh(['sh', agent], { cwd: plain, env: { ...env, SSH_ORIGINAL_COMMAND: 'status' } });
    expect(s.code).toBe(0);
    expect(s.out).toContain('current ' + second);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('unhealthy deploy stays on the previous release and logs rolled back', async () => {
  const { root, base, env, plain, second } = await setup('unhealthy');
  try {
    const r = await sh(['sh', agent], { cwd: plain, env: { ...env, SSH_ORIGINAL_COMMAND: 'deploy ' + second }, stdin: Bun.file(join(root, 'good.bundle')) });
    expect(r.code).not.toBe(0);
    expect(await readlink(join(base, 'current'))).toBe(join(base, 'releases', 'old'));
    expect(await log(base)).toMatch(/ (rolled back|failed) \d+\n$/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('a held deploy.lock makes a second deploy fail, never run in parallel (real flock)', async () => {
  const { root, base, env, plain, second } = await setup('healthy');
  try {
    const holder = Bun.spawn(['flock', join(base, 'deploy.lock'), 'sh', '-c', 'echo held; sleep 30'], { stdout: 'pipe' });
    const reader = holder.stdout.getReader(); await reader.read();
    const r = await sh(['sh', agent], { cwd: plain, env: { ...env, SSH_ORIGINAL_COMMAND: 'deploy ' + second }, stdin: Bun.file(join(root, 'good.bundle')) });
    holder.kill(); await holder.exited;
    expect(r.code).not.toBe(0);
    expect(r.err).toContain('busy');
    expect(await readlink(join(base, 'current'))).toBe(join(base, 'releases', 'old'));
    expect(existsSync(join(base, 'calls'))).toBe(false);
    expect(await log(base)).toContain(' failed ');
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('runner refuses non main sha, sends bundle to ssh, checks version', async () => {
  const root = await mkdtemp(join(tmpdir(), 'btd-agent-runner-'));
  try {
    const { dir, first, second } = await repo(root);
    const clone = join(root, 'clone');
    await git(root, 'clone', '-q', dir, clone);
    const bin = join(root, 'bin'); await mkdir(bin);
    await writeFile(join(bin, 'ssh'), '#!/bin/sh\nfor a; do last=$a; done\necho "$last" > "$CHECK/ssh-cmd"\ncat > "$CHECK/sent.bundle"\n', { mode: 0o700 });
    await writeFile(join(bin, 'curl'), '#!/bin/sh\necho "$*" > "$CHECK/curl-args"\nprintf \'{"revision":"%s","dirty":false}\' "$VERSION_REV"\n', { mode: 0o700 });
    const env = { PATH: bin + ':' + process.env.PATH, CHECK: root, BTD_URL: 'http://stub.invalid', BTD_AGENT_KEY: '/nonexistent', BTD_AGENT_HOST: 'stub-host' };
    const refused = await sh(['sh', runner, first], { cwd: clone, env: { ...env, VERSION_REV: first } });
    expect(refused.code).not.toBe(0);
    expect(existsSync(join(root, 'ssh-cmd'))).toBe(false);
    const ok = await sh(['sh', runner, second], { cwd: clone, env: { ...env, VERSION_REV: second.slice(0, 7) } });
    expect(ok.code, ok.err).toBe(0);
    expect((await readFile(join(root, 'ssh-cmd'), 'utf8')).trim()).toBe('deploy ' + second);
    expect((await git(root, 'bundle', 'list-heads', join(root, 'sent.bundle'))).out).toContain(second + ' refs/heads/main');
    expect(await readFile(join(root, 'curl-args'), 'utf8')).toContain('http://stub.invalid/api/version');
    const wrong = await sh(['sh', runner, second], { cwd: clone, env: { ...env, VERSION_REV: first } });
    expect(wrong.code).not.toBe(0);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('client gone mid upload with closed stderr: incoming emptied and the call logged (receipt S6)', async () => {
  const { root, base, env, plain, second } = await setup('healthy');
  try {
    const partial = join(root, 'partial.bundle');
    await writeFile(partial, (await readFile(join(root, 'good.bundle'))).subarray(0, 30));
    // stderr goes into a pipe whose reader has already exited, so the refusal write raises SIGPIPE.
    const r = await sh(['sh', '-c', '{ sh "$0" < "$1" 2>&1 >/dev/null; } | true', agent, partial], { cwd: plain, env: { ...env, SSH_ORIGINAL_COMMAND: 'deploy ' + second } });
    expect(r.code).toBe(0);
    expect(await incomingEmpty(base)).toBe(true);
    expect(await log(base)).toMatch(/ (refused|failed) \d+\n$/);
    expect(await readlink(join(base, 'current'))).toBe(join(base, 'releases', 'old'));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('logs even when SSH_CLIENT is unset (receipt N3)', async () => {
  const { root, base, plain } = await setup('healthy');
  try {
    const env = { ...process.env, BTD_AGENT_BASE: base, SSH_ORIGINAL_COMMAND: 'nope' } as Record<string, string>;
    delete env.SSH_CLIENT;
    const child = Bun.spawn(['sh', agent], { cwd: plain, env, stdout: 'pipe', stderr: 'pipe' });
    expect(await child.exited).toBe(2);
    expect(await log(base)).toMatch(/ local nope refused 2\n$/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('refuses a bundle whose main does not descend from the live revision (receipt N1 guard)', async () => {
  const { root, base, env, plain } = await setup('healthy');
  try {
    const other = join(root, 'other');
    await mkdir(other);
    await writeFile(join(other, 'README'), 'unrelated synthetic\n');
    await git(other, 'init', '-q'); await git(other, 'add', '.'); await git(other, 'commit', '-qm', 'unrelated');
    const sha = (await git(other, 'rev-parse', 'HEAD')).out.trim();
    await git(other, 'bundle', 'create', '-q', join(root, 'other.bundle'), 'main');
    const r = await sh(['sh', agent], { cwd: plain, env: { ...env, SSH_ORIGINAL_COMMAND: 'deploy ' + sha }, stdin: Bun.file(join(root, 'other.bundle')) });
    expect(r.code).toBe(2);
    expect(r.err).toContain('live revision');
    expect(await readlink(join(base, 'current'))).toBe(join(base, 'releases', 'old'));
    expect(existsSync(join(base, 'calls'))).toBe(false);
    expect(await incomingEmpty(base)).toBe(true);
    expect(await log(base)).toContain(' refused 2');
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('a build tool exiting 2 (tsc does) is logged as failed 2, not taken for a refusal (receipt R1)', async () => {
  const { root, base, env, plain, second } = await setup('healthy');
  try {
    await writeFile(join(base, 'bin', 'bun'), '#!/bin/sh\necho "bun $*" >> "$BTD_AGENT_BASE/calls"\nif [ "$1 $2" = "run typecheck" ]; then exit 2; fi\nif [ "$1" = -e ]; then exit 1; fi\nexit 0\n', { mode: 0o700 });
    const r = await sh(['sh', agent], { cwd: plain, env: { ...env, SSH_ORIGINAL_COMMAND: 'deploy ' + second }, stdin: Bun.file(join(root, 'good.bundle')) });
    expect(r.code).not.toBe(0);
    expect(await log(base)).toMatch(/ failed 2\n$/);
    expect(await readlink(join(base, 'current'))).toBe(join(base, 'releases', 'old'));
    expect(await readFile(join(base, 'calls'), 'utf8')).not.toContain('systemctl restart');
    expect(await incomingEmpty(base)).toBe(true);
  } finally { await rm(root, { recursive: true, force: true }); }
});
