import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { agentsDriftWarning, behindCount, classify, findCandidates, isCommitCall, kitToAppPath, lookalikes, repoSyncStatus } from './kit-sync.mjs';

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), 'kit-sync.mjs');

test('classify tells kit changes, app changes, and conflicts apart', () => {
  assert.equal(classify('a', 'a', 'a'), 'ok');
  assert.equal(classify('a', 'b', 'a'), 'kit-ahead');
  assert.equal(classify('a', 'a', 'b'), 'app-ahead');
  assert.equal(classify('a', 'b', 'c'), 'conflict');
  assert.equal(classify('a', 'b', 'b'), 'ok');
  assert.equal(classify(undefined, 'b', 'c'), 'conflict');
  assert.equal(classify('a', 'a', null), 'missing-in-app');
  assert.equal(classify('a', null, 'a'), 'removed-in-kit');
});

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-sync-'));
  const kit = path.join(root, 'kit');
  const app = path.join(root, 'app');
  fs.mkdirSync(path.join(kit, 'frontend/src'), { recursive: true });
  fs.mkdirSync(app);
  fs.writeFileSync(path.join(kit, 'frontend/src/a.ts'), 'export const a = 1;\n');
  fs.writeFileSync(path.join(kit, 'frontend/src/tokens.css'), ':root{--c:orange}\n');
  fs.writeFileSync(path.join(kit, 'README.md'), 'kit readme\n');
  fs.writeFileSync(path.join(kit, 'kit.json'), JSON.stringify({ ignore: ['README.md'] }));
  const sh = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: 'ignore' });
  sh(kit, 'init', '-q');
  sh(kit, 'add', '-A');
  sh(kit, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'init');
  const env = { ...process.env, KIT_DIR: kit, HOME: root };
  const run = (...args) => {
    try {
      return { code: 0, out: execFileSync('node', [CLI, ...args], { cwd: app, env }).toString() };
    } catch (err) {
      return { code: err.status, out: err.stdout.toString() + err.stderr.toString() };
    }
  };
  const hook = (command, tool = 'Bash') => {
    const input = JSON.stringify({ tool_name: tool, tool_input: { command } });
    return execFileSync('node', [CLI, 'hook'], { cwd: app, env, input }).toString();
  };
  return { kit, app, run, hook };
}

test('isCommitCall matches git commit variants and nothing else', () => {
  const bash = (command) => ({ tool_name: 'Bash', tool_input: { command } });
  assert.ok(isCommitCall(bash('git commit -m "x"')));
  assert.ok(isCommitCall(bash('git add a && git commit -m x')));
  assert.ok(isCommitCall(bash('git -c user.name=t commit -m x')));
  assert.ok(!isCommitCall(bash('git status')));
  assert.ok(!isCommitCall(bash('git log --grep=commitment')));
  assert.ok(!isCommitCall({ tool_name: 'Read', tool_input: { command: 'git commit' } }));
});

test('init copies managed files, skips ignored ones, and installs the agent hook', () => {
  const { app, run, hook } = setup();
  assert.equal(run('init').code, 0);
  assert.ok(fs.existsSync(path.join(app, 'frontend/src/a.ts')));
  assert.ok(!fs.existsSync(path.join(app, 'README.md')));
  const settings = JSON.parse(fs.readFileSync(path.join(app, '.claude/settings.json'), 'utf8'));
  assert.match(JSON.stringify(settings.hooks.PreToolUse), /kit-sync\.mjs hook/);
  assert.match(JSON.stringify(settings.hooks.SessionStart), /kit-sync\.mjs hook/, 'session start runs the behind-upstream check');
  assert.match(JSON.stringify(settings.hooks.Stop), /kit-sync\.mjs hook/, 'stop hook is registered by init');
  assert.equal(run('check').code, 0);
  assert.equal(hook('git commit -m x'), '', 'hook is silent when in sync');
});

test('kit change is reported to the agent hook and pulled', () => {
  const { kit, app, run, hook } = setup();
  run('init');
  fs.writeFileSync(path.join(kit, 'frontend/src/a.ts'), 'export const a = 2;\n');
  const check = run('check');
  assert.equal(check.code, 1);
  assert.match(check.out, /kit has newer versions of: frontend\/src\/a\.ts/);
  assert.equal(hook('git status'), '', 'only commits trigger the warning');
  const warning = JSON.parse(hook('git add -A && git commit -m x'));
  assert.equal(warning.hookSpecificOutput.hookEventName, 'PreToolUse');
  assert.equal(warning.hookSpecificOutput.permissionDecision, 'deny', 'the first commit attempt is stopped so the warning comes first');
  assert.match(warning.hookSpecificOutput.permissionDecisionReason, /offer to sync/);
  assert.match(warning.hookSpecificOutput.permissionDecisionReason, /Do not pull, push/);
  assert.equal(hook('git commit -m x'), '', 'the retry after the warning goes through');
  run('pull');
  assert.equal(fs.readFileSync(path.join(app, 'frontend/src/a.ts'), 'utf8'), 'export const a = 2;\n');
  assert.equal(run('check').code, 0);
});

test('app improvement is flagged and pushed to the kit working tree without auto-committing', () => {
  const { kit, app, run } = setup();
  run('init');
  fs.writeFileSync(path.join(app, 'frontend/src/a.ts'), 'export const a = 3;\n');
  assert.match(run('check').out, /this app changed reusable files the kit does not have/);
  const push = run('push');
  assert.match(push.out, /publish the kit yourself/);
  assert.equal(fs.readFileSync(path.join(kit, 'frontend/src/a.ts'), 'utf8'), 'export const a = 3;\n');
  assert.equal(run('check').code, 0);
  const status = execFileSync('git', ['status', '--porcelain'], { cwd: kit }).toString();
  assert.match(status, /a\.ts/, 'push leaves the kit change uncommitted for the user to review');
});

test('a file changed on both sides is a conflict that pull will not overwrite', () => {
  const { kit, app, run } = setup();
  run('init');
  fs.writeFileSync(path.join(kit, 'frontend/src/a.ts'), 'kit\n');
  fs.writeFileSync(path.join(app, 'frontend/src/a.ts'), 'app\n');
  assert.match(run('check').out, /changed in BOTH places/);
  assert.match(run('pull').out, /Skipped conflicts/);
  assert.equal(fs.readFileSync(path.join(app, 'frontend/src/a.ts'), 'utf8'), 'app\n');
  run('pull', '--force');
  assert.equal(fs.readFileSync(path.join(app, 'frontend/src/a.ts'), 'utf8'), 'kit\n');
});

test('pinned files may differ without any drift report', () => {
  const { app, run, hook } = setup();
  run('init');
  run('pin', 'frontend/src/tokens.css');
  fs.writeFileSync(path.join(app, 'frontend/src/tokens.css'), ':root{--c:teal}\n');
  assert.equal(run('check').code, 0);
  assert.equal(hook('git commit -m x'), '');
});

test('init keeps other settings and adds each hook once', () => {
  const { app, run } = setup();
  fs.mkdirSync(path.join(app, '.claude'));
  fs.writeFileSync(path.join(app, '.claude/settings.json'), JSON.stringify({
    model: 'x',
    hooks: {
      SessionStart: [{ hooks: [{ type: 'command', command: 'node tools/kit-sync.mjs hook' }] }],
      Stop: [{ hooks: [{ type: 'command', command: 'echo custom-stop' }] }],
    },
  }));
  run('init');
  const settings = JSON.parse(fs.readFileSync(path.join(app, '.claude/settings.json'), 'utf8'));
  assert.equal(settings.model, 'x');
  assert.equal(settings.hooks.SessionStart.length, 1);
  assert.equal(settings.hooks.PreToolUse.length, 1);
  assert.equal(settings.hooks.Stop.length, 2, 'preserves existing custom Stop hook alongside kit-sync Stop hook');
  assert.equal(settings.hooks.Stop[0].hooks[0].command, 'echo custom-stop');
  run('init');
  const again = JSON.parse(fs.readFileSync(path.join(app, '.claude/settings.json'), 'utf8')).hooks;
  assert.equal(again.PreToolUse.length, 1, 'init twice adds it once');
  assert.equal(again.SessionStart.length, 1, 'init twice adds it once');
  assert.equal(again.Stop.length, 2, 'init twice adds Stop hook once');

  // hook --install refreshes hooks without re-running init
  fs.rmSync(path.join(app, '.claude/settings.json'));
  assert.equal(run('hook', '--install').code, 0);
  const reinstalled = JSON.parse(fs.readFileSync(path.join(app, '.claude/settings.json'), 'utf8')).hooks;
  assert.equal(reinstalled.SessionStart.length, 1);
  assert.equal(reinstalled.PreToolUse.length, 1);
  assert.equal(reinstalled.Stop.length, 1);
});

test('session start tells the agent to fast-forward when the branch is behind upstream, and never merges', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-behind-'));
  const sh = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, stdio: 'ignore' });
  const origin = path.join(root, 'origin');
  fs.mkdirSync(origin);
  sh(origin, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(origin, 'f.txt'), '1\n');
  sh(origin, 'add', '-A');
  sh(origin, 'commit', '-qm', 'one');
  const work = path.join(root, 'work');
  sh(root, 'clone', '-q', origin, work);
  const sessionStart = () => execFileSync('node', [CLI, 'hook'], { cwd: work, env: { ...process.env, HOME: root }, input: JSON.stringify({ hook_event_name: 'SessionStart', cwd: work }) }).toString();

  assert.equal(behindCount(work), 0);
  assert.equal(sessionStart(), '', 'silent when up to date');

  fs.writeFileSync(path.join(origin, 'f.txt'), '2\n');
  sh(origin, 'commit', '-qam', 'two');
  assert.equal(behindCount(work), 1);
  const notice = JSON.parse(sessionStart());
  assert.equal(notice.hookSpecificOutput.hookEventName, 'SessionStart');
  assert.match(notice.hookSpecificOutput.additionalContext, /1 commit\(s\) behind.*git pull --ff-only/);
  assert.equal(fs.readFileSync(path.join(work, 'f.txt'), 'utf8'), '1\n', 'the hook only fetches, it never changes the working tree');

  assert.equal(behindCount(path.join(root, 'not-a-repo')), 0, 'unknown state is silent');
});

test('isCommitCall supports Antigravity run_command toolCall payloads', () => {
  assert.ok(isCommitCall({ hookEventName: 'PreToolUse', toolCall: { name: 'run_command', args: { CommandLine: 'git commit -m "hi"' } } }));
  assert.ok(!isCommitCall({ hookEventName: 'PreToolUse', toolCall: { name: 'run_command', args: { CommandLine: 'git status' } } }));
  assert.ok(!isCommitCall({ hookEventName: 'PreToolUse', toolCall: { name: 'view_file', args: { CommandLine: 'git commit' } } }));
});

test('repoSyncStatus and kit-sync commands detect dirty, ahead, behind, and offline kit repos', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-remote-'));
  const sh = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, stdio: 'ignore' });
  const origin = path.join(root, 'origin.git');
  fs.mkdirSync(origin);
  sh(origin, 'init', '--bare', '-q');

  const seed = path.join(root, 'seed');
  sh(root, 'clone', '-q', origin, seed);
  fs.mkdirSync(path.join(seed, 'frontend/src'), { recursive: true });
  fs.writeFileSync(path.join(seed, 'frontend/src/a.ts'), 'export const a = 1;\n');
  fs.writeFileSync(path.join(seed, 'README.md'), 'kit readme\n');
  fs.writeFileSync(path.join(seed, 'kit.json'), JSON.stringify({ ignore: ['README.md', 'kit.json'] }));
  sh(seed, 'add', '-A');
  sh(seed, 'commit', '-qm', 'init');
  sh(seed, 'push', '-q', 'origin', 'HEAD');

  const kit = path.join(root, 'kit');
  sh(root, 'clone', '-q', origin, kit);

  const app = path.join(root, 'app');
  fs.mkdirSync(app);
  const env = { ...process.env, KIT_DIR: kit, HOME: root };
  const run = (...args) => execFileSync('node', [CLI, ...args], { cwd: app, env }).toString();

  assert.equal(repoSyncStatus(kit).warnings.length, 0);
  run('init');
  assert.match(run('check'), /in sync with app-kit/);

  // Dirty kit working tree (ignored file so app-vs-kit remains in sync)
  fs.writeFileSync(path.join(kit, 'README.md'), 'kit readme dirty\n');
  const dirtyStatus = repoSyncStatus(kit);
  assert.equal(dirtyStatus.dirty, true);
  assert.match(run('check'), /WARNING: Uncommitted changes/);
  assert.match(run('pull'), /WARNING: Uncommitted changes/);
  assert.match(run('push'), /WARNING: Uncommitted changes/);

  // JSON output stays valid JSON even with warnings (warnings go to stderr)
  const jsonOut = run('check', '--json', '--soft');
  assert.deepEqual(JSON.parse(jsonOut), {});

  // Unpushed commit in kit
  sh(kit, 'add', '-A');
  sh(kit, 'commit', '-qm', 'local commit');
  const aheadStatus = repoSyncStatus(kit);
  assert.equal(aheadStatus.ahead, 1);
  assert.match(run('check'), /1 unpushed commit\(s\)/);

  // Behind upstream (push 2 new commits from seed)
  sh(kit, 'reset', '--hard', 'HEAD~1');
  fs.writeFileSync(path.join(seed, 'extra.txt'), 'new\n');
  sh(seed, 'add', '-A');
  sh(seed, 'commit', '-qm', 'upstream two');
  sh(seed, 'push', '-q');
  const behindStatus = repoSyncStatus(kit);
  assert.equal(behindStatus.behind, 1);
  assert.match(run('check'), /1 commit\(s\) behind upstream/);

  // Hook (Claude Code SessionStart + Antigravity SessionStart + Stop) surfaces kit warnings
  const claudeStart = JSON.parse(execFileSync('node', [CLI, 'hook'], { cwd: app, env, input: JSON.stringify({ hook_event_name: 'SessionStart', cwd: app }) }).toString());
  assert.match(claudeStart.hookSpecificOutput.additionalContext, /1 commit\(s\) behind upstream/);

  const agyStart = JSON.parse(execFileSync('node', [CLI, 'hook'], { cwd: app, env, input: JSON.stringify({ hookEventName: 'SessionStart', cwd: app }) }).toString());
  assert.match(agyStart.injectSteps[0].systemMessage.systemMessage, /1 commit\(s\) behind upstream/);

  const agyStop = JSON.parse(execFileSync('node', [CLI, 'hook'], { cwd: app, env, input: JSON.stringify({ hookEventName: 'Stop', cwd: app }) }).toString());
  assert.equal(agyStop.decision, 'continue');
  assert.match(agyStop.reason, /1 commit\(s\) behind upstream/);

  // Offline / broken remote degrades gracefully without throwing
  sh(kit, 'remote', 'set-url', 'origin', path.join(root, 'nonexistent-remote.git'));
  assert.doesNotThrow(() => repoSyncStatus(kit));
  assert.match(run('check'), /in sync with app-kit/);
});

test('AGENTS.md drift check warns when kitDir/AGENTS.md and ~/.agents/AGENTS.md differ', () => {
  const { kit, app, run } = setup();
  const root = path.dirname(kit);
  const localAgentsDir = path.join(root, '.agents');
  const localAgents = path.join(localAgentsDir, 'AGENTS.md');
  fs.mkdirSync(localAgentsDir, { recursive: true });
  fs.writeFileSync(path.join(kit, 'AGENTS.md'), 'rule 1\n');
  fs.writeFileSync(localAgents, 'rule 1\n');

  assert.equal(agentsDriftWarning(kit, localAgents), null);
  run('init');
  assert.doesNotMatch(run('check').out, /AGENTS\.md DRIFT/);

  // Modify ~/.agents/AGENTS.md without syncing app-kit/AGENTS.md
  fs.writeFileSync(localAgents, 'rule 1\nrule 2\n');
  assert.match(agentsDriftWarning(kit, localAgents), /AGENTS\.md DRIFT/);
  assert.match(run('check').out, /AGENTS\.md DRIFT/);

  const claudePre = JSON.parse(execFileSync('node', [CLI, 'hook'], {
    cwd: app,
    env: { ...process.env, KIT_DIR: kit, HOME: root },
    input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'git commit -m x' } }),
  }).toString());
  assert.match(claudePre.hookSpecificOutput.additionalContext, /AGENTS\.md DRIFT/);

  // Antigravity PreToolUse when app files also drifted uses deny + reason
  fs.writeFileSync(path.join(app, 'frontend/src/a.ts'), 'export const a = 999;\n');
  const agyDeny = JSON.parse(execFileSync('node', [CLI, 'hook'], {
    cwd: app,
    env: { ...process.env, KIT_DIR: kit, HOME: root },
    input: JSON.stringify({ hookEventName: 'PreToolUse', toolCall: { name: 'run_command', args: { CommandLine: 'git commit -m x' } } }),
  }).toString());
  assert.equal(agyDeny.decision, 'deny');
  assert.match(agyDeny.reason, /AGENTS\.md DRIFT/);
});

test('pathMap flattens frontend/ to root, skips backend/: null, and handles pull/push/pin/lookalikes', () => {
  const { kit, app, run } = setup();
  fs.mkdirSync(path.join(kit, 'backend'), { recursive: true });
  fs.writeFileSync(path.join(kit, 'backend/app.py'), 'app = object()\n');

  assert.equal(kitToAppPath('frontend/src/a.ts', { 'frontend/': '', 'backend/': null }), 'src/a.ts');
  assert.equal(kitToAppPath('backend/app.py', { 'frontend/': '', 'backend/': null }), null);

  fs.writeFileSync(path.join(app, '.kit-manifest.json'), JSON.stringify({
    kit,
    synced: '',
    pathMap: { 'frontend/': '', 'backend/': null },
    files: {},
    pinned: [],
  }));

  assert.equal(run('init').code, 0);
  assert.ok(fs.existsSync(path.join(app, 'src/a.ts')), 'frontend/ flattened to app root');
  assert.ok(!fs.existsSync(path.join(app, 'frontend')), 'init does not recreate frontend/');
  assert.ok(!fs.existsSync(path.join(app, 'backend')), 'backend/: null skips backend/');
  assert.equal(run('check').code, 0, 'skipped backend/ does not report missing-in-app');

  // Pull kit change into flattened app path
  fs.writeFileSync(path.join(kit, 'frontend/src/a.ts'), 'export const a = 10;\n');
  fs.writeFileSync(path.join(kit, 'backend/app.py'), 'app = "changed"\n');
  assert.equal(run('check').code, 1);
  run('pull');
  assert.equal(fs.readFileSync(path.join(app, 'src/a.ts'), 'utf8'), 'export const a = 10;\n');
  assert.ok(!fs.existsSync(path.join(app, 'backend/app.py')));
  assert.equal(run('check').code, 0);

  // Push app change from flattened path back to kit
  fs.writeFileSync(path.join(app, 'src/a.ts'), 'export const a = 20;\n');
  run('push');
  assert.equal(fs.readFileSync(path.join(kit, 'frontend/src/a.ts'), 'utf8'), 'export const a = 20;\n');
  assert.equal(run('check').code, 0);

  // Pin using app-relative flattened path maps to kit-relative manifest entry
  assert.equal(run('pin', 'src/tokens.css').code, 0);
  fs.writeFileSync(path.join(app, 'src/tokens.css'), ':root{--c:blue}\n');
  assert.equal(run('check').code, 0);

  // lookalikes ignores mapped synced file + node_modules at any depth, flags actual forks
  fs.mkdirSync(path.join(app, 'packages/web/node_modules/pkg'), { recursive: true });
  fs.writeFileSync(path.join(app, 'packages/web/node_modules/pkg/a.ts'), 'ignored\n');
  fs.mkdirSync(path.join(app, 'src/other'), { recursive: true });
  fs.writeFileSync(path.join(app, 'src/other/a.ts'), 'fork\n');
  assert.deepEqual(
    lookalikes(app, ['frontend/src/a.ts', 'frontend/src/tokens.css', 'backend/app.py'], [], { 'frontend/': '', 'backend/': null }),
    ['src/other/a.ts (kit: frontend/src/a.ts)'],
  );
});

test('candidate detection flags reusable files and integrations, filters domain files, and enforces PreToolUse + Stop', () => {
  const { kit, app, run, hook } = setup();
  const sh = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, stdio: 'ignore' });
  sh(app, 'init', '-q');
  fs.writeFileSync(path.join(app, '.kit-manifest.json'), JSON.stringify({
    kit,
    synced: '',
    pathMap: { 'frontend/': '', 'backend/': null },
    domainTerms: ['hair', 'exam'],
    files: {},
    pinned: [],
    appOnly: [],
  }));
  run('init');
  sh(app, 'add', '.kit-manifest.json', 'src/a.ts', 'src/tokens.css');
  sh(app, 'commit', '-qm', 'base');

  const write = (rel, text) => {
    fs.mkdirSync(path.join(app, path.dirname(rel)), { recursive: true });
    fs.writeFileSync(path.join(app, rel), text);
  };

  // Candidates that MUST be flagged
  write('src/components/common/ChairModal.tsx', 'export function ChairModal() { return null; }\n');
  write('functions/api/stripeWebhook.ts', 'export async function onRequestPost() { return new Response("ok"); }\n');
  write('src/__tests__/standards/noFoo.test.ts', '// synthetic hair word in test body should not suppress\nconst hair = 1;\n');

  // Non-candidates that MUST be filtered out cleanly
  write('src/components/common/DomainCoupled.tsx', 'import { Home } from "../../pages/Home";\nexport const x = Home;\n');
  write('src/lib/hairSizing.ts', 'export const size = 1;\n');
  write('src/lib/useGuide.ts', 'export function useHairProfile() { return "example"; }\n');
  write('src/lib/pureNote.ts', '// example comment should not match short prefix\nexport const note = 1;\n');
  write('src/pages/SettingsPage.tsx', 'export const SettingsPage = () => null;\n');

  const manifest = JSON.parse(fs.readFileSync(path.join(app, '.kit-manifest.json'), 'utf8'));
  const found = findCandidates(app, kit, manifest, { mode: 'working' });
  assert.deepEqual(
    found.map((c) => c.path),
    [
      'functions/api/stripeWebhook.ts',
      'src/__tests__/standards/noFoo.test.ts',
      'src/components/common/ChairModal.tsx',
      'src/lib/pureNote.ts',
    ],
  );

  // `candidates --json` and `check` surface candidates while keeping `check --json --soft` valid JSON
  const candJson = JSON.parse(run('candidates', '--json').out);
  assert.equal(candJson.length, 4);
  const checkRes = run('check');
  assert.equal(checkRes.code, 0);
  assert.match(checkRes.out, /ChairModal\.tsx/);
  assert.deepEqual(JSON.parse(execFileSync('node', [CLI, 'check', '--json', '--soft'], { cwd: app, env: { ...process.env, KIT_DIR: kit, HOME: path.dirname(kit) } }).toString()), {});

  // Stop hook blocks in Claude Code (and continues in Antigravity) when candidates exist, skips when stop_hook_active
  const claudeStop = JSON.parse(execFileSync('node', [CLI, 'hook'], {
    cwd: app,
    env: { ...process.env, KIT_DIR: kit, HOME: path.dirname(kit) },
    input: JSON.stringify({ hook_event_name: 'Stop', cwd: app }),
  }).toString());
  assert.equal(claudeStop.decision, 'block');
  assert.match(claudeStop.reason, /ChairModal\.tsx/);
  assert.equal(execFileSync('node', [CLI, 'hook'], {
    cwd: app,
    env: { ...process.env, KIT_DIR: kit, HOME: path.dirname(kit) },
    input: JSON.stringify({ hook_event_name: 'Stop', stop_hook_active: true, cwd: app }),
  }).toString(), '');

  // PreToolUse catches staged lookalikes and staged candidates on first commit attempt, allows retry
  write('src/other/a.ts', 'export const a = 99;\n');
  sh(app, 'add', 'src/other/a.ts', 'src/components/common/ChairModal.tsx');
  const deny = JSON.parse(hook('git commit -m "wip"'));
  assert.equal(deny.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(deny.hookSpecificOutput.permissionDecisionReason, /src\/other\/a\.ts \(kit: frontend\/src\/a\.ts\)/);
  assert.match(deny.hookSpecificOutput.permissionDecisionReason, /ChairModal\.tsx/);
  assert.equal(hook('git commit -m "wip"'), '', 'retry passes once warned');

  // app-only silences candidate prompts
  assert.equal(run('app-only', 'src/components/common/ChairModal.tsx', 'functions/api/stripeWebhook.ts', 'src/__tests__/standards/noFoo.test.ts', 'src/lib/pureNote.ts').code, 0);
  assert.deepEqual(JSON.parse(run('candidates', '--json').out), []);
  assert.equal(execFileSync('node', [CLI, 'hook'], {
    cwd: app,
    env: { ...process.env, KIT_DIR: kit, HOME: path.dirname(kit) },
    input: JSON.stringify({ hook_event_name: 'Stop', cwd: app }),
  }).toString(), '');

  // components/display/ is also treated as a shared candidate directory
  write('src/components/display/MetricChip.tsx', 'export function MetricChip() { return null; }\n');
  assert.deepEqual(
    findCandidates(app, kit, JSON.parse(fs.readFileSync(path.join(app, '.kit-manifest.json'), 'utf8')), { mode: 'working' }).map((c) => c.path),
    ['src/components/display/MetricChip.tsx'],
  );
});

test('init treats pre-existing differing app files as conflicts and preserves base hashes on re-init', () => {
  const { kit, app, run } = setup();
  fs.mkdirSync(path.join(app, 'frontend/src'), { recursive: true });
  fs.writeFileSync(path.join(app, 'frontend/src/tokens.css'), ':root{--c:custom}\n');

  assert.equal(run('init').code, 0);
  const check = run('check');
  assert.equal(check.code, 1);
  assert.match(check.out, /changed in BOTH places: frontend\/src\/tokens\.css/);

  // Neither push nor pull may silently overwrite the conflict without --force
  run('push');
  assert.equal(fs.readFileSync(path.join(kit, 'frontend/src/tokens.css'), 'utf8'), ':root{--c:orange}\n');
  run('pull');
  assert.equal(fs.readFileSync(path.join(app, 'frontend/src/tokens.css'), 'utf8'), ':root{--c:custom}\n');

  // Re-running init after the kit advances a synced file keeps it kit-ahead (not app-ahead)
  fs.writeFileSync(path.join(kit, 'frontend/src/a.ts'), 'export const a = 99;\n');
  assert.equal(run('init').code, 0);
  const afterReinit = run('check');
  assert.match(afterReinit.out, /kit has newer versions of: frontend\/src\/a\.ts/);
  run('push');
  assert.equal(fs.readFileSync(path.join(kit, 'frontend/src/a.ts'), 'utf8'), 'export const a = 99;\n', 're-init must not make stale app file overwrite kit on push');
});

test('missing KIT_DIR fails cleanly with exit 2', () => {
  const { app } = setup();
  let status = 0;
  let stderr = '';
  try {
    execFileSync('node', [CLI, 'init'], {
      cwd: app,
      env: { ...process.env, KIT_DIR: path.join(app, 'does-not-exist') },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    status = err.status;
    stderr = err.stderr.toString();
  }
  assert.equal(status, 2);
  assert.match(stderr, /KIT_DIR does not exist/);
});

test('check exits 3 (not 2) when the kit is unreachable', () => {
  const app = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-sync-unreachable-'));
  fs.writeFileSync(path.join(app, '.kit-manifest.json'), JSON.stringify({ files: {}, pinned: [] }));
  let status = 0;
  try {
    execFileSync('node', [CLI, 'check'], {
      cwd: app,
      env: { ...process.env, KIT_DIR: path.join(app, 'does-not-exist') },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    status = err.status;
  }
  assert.equal(status, 3);
});
