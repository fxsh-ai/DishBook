#!/usr/bin/env node
/**
 * kit-sync: keeps an app's copy of app-kit files in step with the kit, in both directions.
 *
 *   init            copy kit files into this app, write .kit-manifest.json, add the agent hook
 *   check [--json]  report drift and candidate reusable files; exit 1 if drifted (use --soft to always exit 0)
 *   candidates      list modified/added/untracked files that look like reusable app-kit candidates
 *   pull [--force]  copy kit-ahead files into the app (conflicts need --force)
 *   push [--force]  copy app-ahead files into the local kit clone (you commit and push it)
 *   pin <path>      stop tracking a file that is meant to differ (e.g. brand tokens)
 *   app-only <path> mark a new app file as intentionally app-specific (silences candidate prompts)
 *   hook [--install]
 *                   `--install`: write/update SessionStart, PreToolUse, and Stop hooks in .claude/settings.json.
 *                   Otherwise reads Claude Code & Antigravity hook JSON on stdin. SessionStart: warns if branch is behind upstream, kit repo
 *                   (local or cached) is dirty/ahead/behind, AGENTS.md drifted from ~/.agents/AGENTS.md, app files
 *                   drifted from the kit, or look-alikes exist. PreToolUse (Bash / run_command): silent unless
 *                   running `git commit` while drifted, unsynced, or staging look-alikes/kit candidates.
 *                   Stop: blocks/continues if drifted, unsynced, or reusable candidates exist.
 *
 * Manifest options:
 *   pathMap         optional kit-prefix -> app-prefix map (e.g. {"frontend/": "", "backend/": null} to flatten
 *                   frontend/ to repo root and skip backend/).
 *   domainTerms     optional list of app-specific terms (case-insensitive word/identifier match) excluded from candidates.
 *   appOnly         list of app-relative paths silenced from candidate detection.
 *
 * Three-way compare: the manifest stores each file's kit hash at last sync, so "the kit changed"
 * and "this app changed" are told apart, and both changing is reported as a conflict.
 * Kit location: $KIT_DIR (local clone) or a cached clone of the manifest's repo in ~/.cache/app-kit.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MANIFEST = '.kit-manifest.json';
const DEFAULT_KIT_URL = 'https://github.com/fxsh-ai/app-kit.git';
const FETCH_TTL_MS = 6 * 60 * 60 * 1000;
const ALWAYS_IGNORED = ['.git', 'node_modules', '.DS_Store', MANIFEST];
const HOOK_COMMAND = 'node tools/kit-sync.mjs hook';
const HOOK_ENTRY = { matcher: 'Bash', hooks: [{ type: 'command', command: HOOK_COMMAND }] };
const isKitHook = (entry) => (entry.hooks ?? []).some((h) => h.command === HOOK_COMMAND);
const COMMIT_COMMAND = /(^|[;&|(]\s*|\s)git\s+(-[cC]\s+\S+\s+|-\S+\s+)*commit\b/;
const SHARED_DIR_RE = /(?:^|\/)(?:components\/(?:common|controls|display|forms|gestures|motion|navigation|overlays|surfaces)|hooks|lib|utils|styles\/modules|__tests__\/standards|e2e\/support|backend\/services|backend\/middleware)\//;
const INTEGRATION_RE = /(?:zoho|stripe|supabase|resend|postmark|sendgrid|sentry|posthog|analytics|oauth|webhook|checkout|billing)/i;
const JS_DOMAIN_IMPORT_RE = /(?:from\s+['"][^'"]*|import\s*(?:\(\s*)?['"][^'"]*|require\s*\(\s*['"][^'"]*)(?:^|\/)(?:pages|domain|context|routes)(?:\/|['"])/;
const PY_DOMAIN_IMPORT_RE = /^\s*(?:from|import)\s+[\w.]*(?:\s|\.)(?:pages|domain|context|routes)(?:\.|[\s,]|$)/m;
const TEST_FILE_RE = /(?:^|\/)__tests__\/|\.(?:test|spec)\.[^.]+$|_test\.py$/i;
const SKIP_CANDIDATE_EXT_RE = /\.(?:png|jpe?g|gif|webp|ico|svg|woff2?|ttf|eot|pdf|lock|tsbuildinfo|map)$/i;

const sha = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const git = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
const readJson = (file, fallback) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : fallback);
const normalizeRel = (p) => p.replace(/\\/g, '/').replace(/^\.\//, '');

/** Map a kit-relative path to an app-relative path via manifest.pathMap (returns null when skipped). */
export function kitToAppPath(kitRel, pathMap) {
  const rel = normalizeRel(kitRel);
  if (!pathMap || typeof pathMap !== 'object') return rel;
  const entries = Object.entries(pathMap).sort(([a], [b]) => b.length - a.length);
  for (const [rawPrefix, target] of entries) {
    const prefix = normalizeRel(rawPrefix);
    if (rel === prefix) return target === null ? null : normalizeRel(target);
    const dirPrefix = prefix.endsWith('/') ? prefix : `${prefix}/`;
    if (rel.startsWith(dirPrefix)) {
      if (target === null) return null;
      const rest = rel.slice(dirPrefix.length);
      const cleanTarget = normalizeRel(target);
      if (!cleanTarget) return rest;
      return (cleanTarget.endsWith('/') ? cleanTarget : `${cleanTarget}/`) + rest;
    }
  }
  return rel;
}

/** Map an app-relative path back to a kit-relative path via manifest.pathMap and known kit paths. */
export function appToKitPath(appRel, pathMap, knownKitFiles = []) {
  const rel = normalizeRel(appRel);
  const known = knownKitFiles instanceof Set ? knownKitFiles : new Set(knownKitFiles);
  if (known.has(rel)) return rel;
  if (!pathMap || typeof pathMap !== 'object') return rel;
  const entries = Object.entries(pathMap)
    .filter(([, target]) => target !== null)
    .sort(([, a], [, b]) => b.length - a.length);
  const candidates = [];
  for (const [rawPrefix, rawTarget] of entries) {
    const prefix = normalizeRel(rawPrefix);
    const target = normalizeRel(rawTarget);
    const kitDirPrefix = prefix.endsWith('/') ? prefix : `${prefix}/`;
    if (!target) {
      candidates.push(`${kitDirPrefix}${rel}`);
    } else if (rel === target) {
      candidates.push(prefix);
    } else {
      const appDirPrefix = target.endsWith('/') ? target : `${target}/`;
      if (rel.startsWith(appDirPrefix)) candidates.push(`${kitDirPrefix}${rel.slice(appDirPrefix.length)}`);
    }
  }
  for (const cand of candidates) if (known.has(cand)) return cand;
  return candidates[0] ?? rel;
}

function isIgnored(rel, ignore) {
  const norm = normalizeRel(rel);
  const segments = norm.split('/');
  return [...ALWAYS_IGNORED, ...ignore].some((rawEntry) => {
    const entry = normalizeRel(rawEntry).replace(/\/+$/, '');
    if (!entry) return false;
    if (norm === entry || norm.startsWith(`${entry}/`) || path.basename(norm) === entry) return true;
    return !entry.includes('/') && segments.includes(entry);
  });
}

function effectiveAppIgnore(kitIgnore, pathMap) {
  const out = new Set(kitIgnore);
  for (const entry of kitIgnore) {
    const mapped = kitToAppPath(entry, pathMap);
    if (mapped !== null) out.add(mapped);
  }
  return [...out];
}

export function listFiles(root, ignore) {
  const out = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, entry.name);
      const rel = path.relative(root, abs).split(path.sep).join('/');
      if (isIgnored(rel, ignore)) continue;
      if (entry.isDirectory()) walk(abs);
      else if (entry.isFile()) out.push(rel);
    }
  };
  walk(root);
  return out.sort();
}

/** Classify every kit-managed file. Pure given the three hashes, so it is unit-tested directly. */
export function classify(base, kit, app) {
  if (kit === null) return 'removed-in-kit';
  if (app === null) return 'missing-in-app';
  if (app === kit) return 'ok';
  if (base === undefined) return 'conflict';
  if (app === base) return 'kit-ahead';
  if (kit === base) return 'app-ahead';
  return 'conflict';
}

function findUp(file, start = process.cwd()) {
  for (let dir = start; ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, file))) return dir;
    if (path.dirname(dir) === dir) return null;
  }
}

const findAppRoot = (start = process.cwd()) => findUp(MANIFEST, start);
const findKitRoot = (start = process.cwd()) => {
  const dir = findUp('kit.json', start);
  return dir && fs.existsSync(path.join(dir, '.git')) ? dir : null;
};

function resolveKit(manifest, { quiet }) {
  if (process.env.KIT_DIR) {
    if (!fs.existsSync(process.env.KIT_DIR)) {
      if (!quiet) console.error(`kit-sync: KIT_DIR does not exist: ${process.env.KIT_DIR}`);
      return null;
    }
    return process.env.KIT_DIR;
  }
  const dir = path.join(os.homedir(), '.cache', 'app-kit');
  try {
    if (!fs.existsSync(path.join(dir, '.git'))) {
      fs.mkdirSync(path.dirname(dir), { recursive: true });
      execFileSync('git', ['clone', '--quiet', manifest?.kit ?? DEFAULT_KIT_URL, dir], { stdio: 'ignore' });
    } else {
      const fetchHead = path.join(dir, '.git', 'FETCH_HEAD');
      const fresh = fs.existsSync(fetchHead) && Date.now() - fs.statSync(fetchHead).mtimeMs < FETCH_TTL_MS;
      if (!fresh) git(dir, 'pull', '--ff-only', '--quiet');
    }
  } catch (err) {
    if (!quiet) console.error(`kit-sync: could not refresh the kit (${err.message.split('\n')[0]}); using the cached copy if any.`);
    if (!fs.existsSync(path.join(dir, '.git'))) return null;
  }
  return dir;
}

function kitConfig(kitDir) {
  return readJson(path.join(kitDir, 'kit.json'), { ignore: [] });
}

export function computeStatus(appRoot, kitDir, manifest) {
  const ignore = kitConfig(kitDir).ignore ?? [];
  const pathMap = manifest.pathMap;
  const pinned = new Set((manifest.pinned ?? []).map(normalizeRel));
  const kitFiles = listFiles(kitDir, ignore);
  const kitSet = new Set(kitFiles);
  const result = {};
  for (const rel of kitFiles) {
    const appRel = kitToAppPath(rel, pathMap);
    if (appRel === null) continue;
    if (pinned.has(rel) || pinned.has(appRel)) continue;
    const appFile = path.join(appRoot, appRel);
    result[rel] = classify(manifest.files?.[rel], sha(path.join(kitDir, rel)), fs.existsSync(appFile) ? sha(appFile) : null);
  }
  for (const rel of Object.keys(manifest.files ?? {})) {
    const appRel = kitToAppPath(rel, pathMap);
    if (appRel === null) continue;
    if (!kitSet.has(rel) && !pinned.has(rel) && !pinned.has(appRel)) result[rel] = 'removed-in-kit';
  }
  return result;
}

const group = (status) => {
  const groups = {};
  for (const [file, kind] of Object.entries(status)) if (kind !== 'ok') (groups[kind] ??= []).push(file);
  return groups;
};

function copyFile(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
}

function writeManifest(appRoot, manifest) {
  fs.writeFileSync(path.join(appRoot, MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`);
}

function describe(groups) {
  const names = (list) => `${list.slice(0, 8).join(', ')}${list.length > 8 ? `, +${list.length - 8} more` : ''}`;
  const parts = [];
  if (groups['kit-ahead']) parts.push(`kit has newer versions of: ${names(groups['kit-ahead'])} (fix: pull)`);
  if (groups['app-ahead']) parts.push(`this app changed reusable files the kit does not have: ${names(groups['app-ahead'])} (fix: push, or pin if intentional)`);
  if (groups.conflict) parts.push(`changed in BOTH places: ${names(groups.conflict)} (needs a human decision)`);
  if (groups['missing-in-app']) parts.push(`missing here: ${names(groups['missing-in-app'])} (pull to restore, or pin if intentional)`);
  if (groups['removed-in-kit']) parts.push(`removed from the kit: ${names(groups['removed-in-kit'])}`);
  return parts;
}

/** Working tree + upstream sync status for a git repo (offline-safe: fetch failures are ignored). */
export function repoSyncStatus(cwd, { fetch = true, fetchTimeoutMs = 5000 } = {}) {
  const out = { dirty: false, ahead: 0, behind: 0, warnings: [] };
  if (!cwd || !fs.existsSync(path.join(cwd, '.git'))) return out;
  if (fetch) {
    try { execFileSync('git', ['fetch', '--quiet'], { cwd, stdio: 'ignore', timeout: fetchTimeoutMs }); } catch { /* offline, no remote, or timeout */ }
  }
  try { out.dirty = Boolean(git(cwd, 'status', '--porcelain')); } catch { /* ignore */ }
  try {
    const n = Number.parseInt(git(cwd, 'rev-list', '--count', '@{u}..HEAD'), 10);
    if (Number.isFinite(n)) out.ahead = n;
  } catch { /* no upstream */ }
  try {
    const n = Number.parseInt(git(cwd, 'rev-list', '--count', 'HEAD..@{u}'), 10);
    if (Number.isFinite(n)) out.behind = n;
  } catch { /* no upstream */ }
  if (out.dirty) out.warnings.push(`Uncommitted changes in ${cwd} (review and commit or discard).`);
  if (out.ahead) out.warnings.push(`${cwd} has ${out.ahead} unpushed commit(s) ahead of upstream (run: git -C ${cwd} push).`);
  if (out.behind) out.warnings.push(`${cwd} is ${out.behind} commit(s) behind upstream (run: git -C ${cwd} pull --ff-only).`);
  return out;
}

/** Commits the current branch is behind its upstream (after a short fetch); 0 when unknown (no upstream, offline, timeout). */
export function behindCount(cwd, { fetchTimeoutMs = 5000 } = {}) {
  return repoSyncStatus(cwd, { fetch: true, fetchTimeoutMs }).behind;
}

/** Warn if both kitDir/AGENTS.md and ~/.agents/AGENTS.md exist and differ. */
export function agentsDriftWarning(kitDir, localAgents = path.join(os.homedir(), '.agents', 'AGENTS.md')) {
  const kitAgents = path.join(kitDir, 'AGENTS.md');
  if (!fs.existsSync(kitAgents) || !fs.existsSync(localAgents)) return null;
  if (sha(kitAgents) === sha(localAgents)) return null;
  return `AGENTS.md DRIFT: ${kitAgents} differs from ${localAgents}. One was modified without syncing the other — diff and sync them, then commit/push app-kit or run instructions-sync.`;
}

function realOrResolve(dir) {
  try { return fs.realpathSync(dir); } catch { return path.resolve(dir); }
}

/** Collect repo sync warnings (dirty/ahead/behind) and AGENTS.md drift across kitDir and local/cached app-kit clones. */
export function collectEnvWarnings(kitDir, { fetch = true } = {}) {
  const dirs = [];
  const seen = new Set();
  const add = (dir) => {
    if (!dir || !fs.existsSync(path.join(dir, '.git'))) return;
    const key = realOrResolve(dir);
    if (seen.has(key)) return;
    seen.add(key);
    dirs.push(dir);
  };
  add(kitDir);
  add(path.join(os.homedir(), 'Documents', 'Code', 'app-kit'));
  add(path.join(os.homedir(), '.cache', 'app-kit'));

  const warnings = [];
  for (const dir of dirs) {
    warnings.push(...repoSyncStatus(dir, { fetch }).warnings);
    const drift = agentsDriftWarning(dir);
    if (drift) warnings.push(drift);
  }
  return [...new Set(warnings)];
}

/** Adds SessionStart, PreToolUse (Bash), and Stop hooks to .claude/settings.json while keeping existing entries. */
export function installHook(appRoot) {
  const file = path.join(appRoot, '.claude', 'settings.json');
  const settings = readJson(file, {});
  const hooks = (settings.hooks ??= {});
  const start = (hooks.SessionStart ??= []);
  if (!start.some(isKitHook)) start.push({ hooks: [{ type: 'command', command: HOOK_COMMAND }] });
  const pre = (hooks.PreToolUse ??= []);
  if (!pre.some(isKitHook)) pre.push(HOOK_ENTRY);
  const stop = (hooks.Stop ??= []);
  if (!stop.some(isKitHook)) stop.push({ hooks: [{ type: 'command', command: HOOK_COMMAND }] });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(settings, null, 2)}\n`);
  console.log(`Wrote the session-start, pre-commit, and stop hooks to ${path.relative(appRoot, file)}.`);
}

const hookEvent = (payload) => payload?.hook_event_name ?? payload?.hookEventName ?? '';
const hookCwd = (payload) => payload?.cwd ?? payload?.workspacePaths?.[0] ?? process.cwd();
const isAntigravity = (payload) => Boolean(payload?.hookEventName);

/** True when a PreToolUse payload is a Bash / run_command call that runs `git commit`. */
export function isCommitCall(payload) {
  const tool = payload?.tool_name ?? payload?.toolName ?? payload?.toolCall?.name;
  if (tool !== 'Bash' && tool !== 'run_command') return false;
  const input = payload?.tool_input ?? payload?.toolInput ?? payload?.toolCall?.args ?? {};
  return COMMIT_COMMAND.test(input.command ?? input.CommandLine ?? '');
}

function readStdin() {
  try { return JSON.parse(fs.readFileSync(0, 'utf8') || '{}'); } catch { return {}; }
}

/** App files that share a basename with a kit file but live elsewhere: likely forks of a kit component. */
export function lookalikes(appRoot, kitFiles, ignore, pathMap = undefined, onlyFiles = null) {
  const kitByName = new Map();
  const expectedAppPaths = new Set();
  for (const f of kitFiles) {
    const appRel = kitToAppPath(f, pathMap);
    if (appRel !== null) {
      expectedAppPaths.add(appRel);
      if (path.basename(f) !== '__init__.py') kitByName.set(path.basename(f), f);
    }
  }
  const appIgnore = effectiveAppIgnore([...ignore, 'node_modules', 'dist', 'coverage'], pathMap);
  const files = onlyFiles
    ? [...new Set([...onlyFiles].map(normalizeRel))].filter((f) => {
        if (isIgnored(f, appIgnore)) return false;
        const abs = path.join(appRoot, f);
        return fs.existsSync(abs) && fs.statSync(abs).isFile();
      })
    : listFiles(appRoot, appIgnore);
  return files
    .filter((f) => !expectedAppPaths.has(f) && /\.(tsx?|py|mjs)$/.test(f) && kitByName.has(path.basename(f)))
    .sort()
    .map((f) => `${f} (kit: ${kitByName.get(path.basename(f))})`);
}

function repoRelativeSubpath(appRoot) {
  try {
    const top = realOrResolve(git(appRoot, 'rev-parse', '--show-toplevel'));
    const app = realOrResolve(appRoot);
    if (top === app) return '';
    return path.relative(top, app).split(path.sep).join('/');
  } catch {
    return '';
  }
}

export function listStagedFiles(appRoot) {
  try {
    const out = execFileSync(
      'git',
      ['-c', 'core.quotepath=false', 'diff', '--cached', '--name-only', '--diff-filter=AM', '--relative'],
      { cwd: appRoot, stdio: ['ignore', 'pipe', 'pipe'] },
    ).toString();
    return [...new Set(out.split(/\r?\n/).map(normalizeRel).filter(Boolean))];
  } catch {
    return [];
  }
}

export function listWorkingFiles(appRoot) {
  try {
    const out = execFileSync(
      'git',
      ['-c', 'core.quotepath=false', 'status', '--porcelain', '-uall'],
      { cwd: appRoot, stdio: ['ignore', 'pipe', 'pipe'] },
    ).toString();
    const prefix = repoRelativeSubpath(appRoot);
    const files = [];
    for (const line of out.split(/\r?\n/)) {
      if (line.length < 4) continue;
      const xy = line.slice(0, 2);
      if (xy === 'D ' || xy === ' D' || xy === 'DD' || xy === '!!') continue;
      let rel = line.slice(3);
      if (xy[0] === 'R' || xy[0] === 'C') {
        const arrow = rel.lastIndexOf(' -> ');
        if (arrow !== -1) rel = rel.slice(arrow + 4);
      }
      rel = normalizeRel(rel.replace(/^"(.*)"$/, '$1'));
      if (prefix) {
        if (!rel.startsWith(`${prefix}/`)) continue;
        rel = rel.slice(prefix.length + 1);
      }
      if (rel) files.push(rel);
    }
    return [...new Set(files)];
  } catch {
    return [];
  }
}

function tokenizeIdentifiers(text) {
  const split = text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase();
  return new Set(split.split(/[^a-z0-9]+/).filter(Boolean));
}

function hasDomainTerm(text, terms) {
  if (!terms.length || !text) return false;
  let tokens = null;
  for (const rawTerm of terms) {
    const term = String(rawTerm ?? '').trim().toLowerCase();
    if (!term) continue;
    if (/^[a-z0-9]+$/.test(term)) {
      tokens ??= tokenizeIdentifiers(text);
      if (tokens.has(term)) return true;
    } else {
      const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, 'i').test(text)) return true;
    }
  }
  return false;
}

const importsAppDomain = (content) => JS_DOMAIN_IMPORT_RE.test(content) || PY_DOMAIN_IMPORT_RE.test(content);

/** Detect modified/added/untracked files that look like reusable kit code or third-party integrations. */
export function findCandidates(appRoot, kitDir, manifest, { mode = 'working', files = null } = {}) {
  const kitIgnore = kitConfig(kitDir).ignore ?? [];
  const pathMap = manifest.pathMap;
  const appIgnore = effectiveAppIgnore(kitIgnore, pathMap);

  const tracked = new Set();
  for (const kitRel of Object.keys(manifest.files ?? {})) {
    const mapped = kitToAppPath(kitRel, pathMap);
    if (mapped !== null) tracked.add(mapped);
    tracked.add(normalizeRel(kitRel));
  }
  for (const pinRel of manifest.pinned ?? []) {
    const mapped = kitToAppPath(pinRel, pathMap);
    if (mapped !== null) tracked.add(mapped);
    tracked.add(normalizeRel(pinRel));
  }

  const appOnly = (manifest.appOnly ?? []).map((p) => normalizeRel(p).replace(/\/+$/, ''));
  const isAppOnly = (rel) => appOnly.some((entry) => rel === entry || rel.startsWith(`${entry}/`));
  const domainTerms = Array.isArray(manifest.domainTerms) ? manifest.domainTerms : [];
  const rawFiles = files ?? (mode === 'staged' ? listStagedFiles(appRoot) : listWorkingFiles(appRoot));

  const candidates = [];
  for (const rawRel of rawFiles) {
    const rel = normalizeRel(rawRel);
    if (!rel || tracked.has(rel) || isAppOnly(rel) || isIgnored(rel, appIgnore)) continue;
    if (SKIP_CANDIDATE_EXT_RE.test(rel)) continue;
    const abs = path.join(appRoot, rel);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) continue;

    const inSharedDir = SHARED_DIR_RE.test(rel);
    const isIntegration = INTEGRATION_RE.test(rel);
    if (!inSharedDir && !isIntegration) continue;
    if (hasDomainTerm(rel, domainTerms)) continue;

    const content = fs.readFileSync(abs, 'utf8');
    if (importsAppDomain(content)) continue;
    if (!TEST_FILE_RE.test(rel) && hasDomainTerm(content, domainTerms)) continue;

    const reasons = [];
    if (inSharedDir) reasons.push('shared dir');
    if (isIntegration) reasons.push('third-party integration');
    candidates.push({ path: rel, reason: reasons.join(' + ') });
  }
  return candidates.sort((a, b) => a.path.localeCompare(b.path));
}

function emitHookContext(payload, eventName, text) {
  if (isAntigravity(payload)) {
    if (eventName === 'SessionStart') console.log(JSON.stringify({ injectSteps: [{ systemMessage: { systemMessage: text } }] }));
    return;
  }
  console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: eventName, additionalContext: text } }));
}

function emitHookDeny(payload, reason) {
  if (isAntigravity(payload)) {
    console.log(JSON.stringify({ decision: 'deny', reason }));
    return;
  }
  console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }));
}

/** SessionStart: tell the agent about upstream lag, kit repo sync/AGENTS drift, app-kit drift, and look-alikes. */
function sessionNotice(payload) {
  const cwd = hookCwd(payload);
  const notes = [];
  const behind = behindCount(cwd);
  if (behind) notes.push(`This branch is ${behind} commit(s) behind its upstream. Before editing code, run \`git pull --ff-only\` (stash nothing, never merge or rebase on your own). If it cannot fast-forward, tell the user instead.`);
  const appRoot = findAppRoot(cwd);
  if (appRoot) {
    const manifest = readJson(path.join(appRoot, MANIFEST), {});
    const kitDir = resolveKit(manifest, { quiet: true });
    if (kitDir) {
      const ignore = kitConfig(kitDir).ignore ?? [];
      notes.push(...collectEnvWarnings(kitDir));
      const groups = group(computeStatus(appRoot, kitDir, manifest));
      if (Object.keys(groups).length) notes.push(`app-kit drift (both directions): ${describe(groups).join('; ')}. Ask the user before node tools/kit-sync.mjs pull | push | pin <path>.`);
      const forks = lookalikes(appRoot, listFiles(kitDir, ignore), ignore, manifest.pathMap);
      if (forks.length) notes.push(`These app files share a name with app-kit files; check whether they are variations and prefer the kit component or fold the change into the kit: ${forks.slice(0, 10).join(', ')}.`);
    }
  } else {
    const kitRoot = findKitRoot(cwd);
    if (kitRoot) notes.push(...collectEnvWarnings(kitRoot));
  }
  if (notes.length) emitHookContext(payload, 'SessionStart', notes.join('\n'));
}

/** Stop: surface app-kit drift, reusable candidates, kit repo sync warnings, and AGENTS.md drift before finishing. */
function stopNotice(payload) {
  if (payload.stop_hook_active || payload.continuationActive) return;
  const cwd = hookCwd(payload);
  const issues = [];
  const appRoot = findAppRoot(cwd);
  if (appRoot) {
    const manifest = readJson(path.join(appRoot, MANIFEST), {});
    const kitDir = resolveKit(manifest, { quiet: true });
    if (kitDir) {
      const groups = group(computeStatus(appRoot, kitDir, manifest));
      if (Object.keys(groups).length) issues.push(`app-kit drift: ${describe(groups).join('; ')}.`);
      const candidates = findCandidates(appRoot, kitDir, manifest, { mode: 'working' });
      if (candidates.length) {
        issues.push(`reusable app-kit candidates detected: ${candidates.map((c) => `${c.path} (${c.reason})`).join(', ')}. Promote reusable code to app-kit or run \`node tools/kit-sync.mjs app-only <path>\`.`);
      }
      issues.push(...collectEnvWarnings(kitDir));
    }
  } else {
    const kitRoot = findKitRoot(cwd);
    if (kitRoot) issues.push(...collectEnvWarnings(kitRoot));
  }
  if (!issues.length) return;
  console.log(JSON.stringify({ decision: isAntigravity(payload) ? 'continue' : 'block', reason: issues.join('\n') }));
}

function printWarnings(warnings, { toStderr = false } = {}) {
  for (const w of warnings) (toStderr ? console.error : console.log)(`WARNING: ${w}`);
}

function main(argv) {
  const [cmd = 'check', ...rest] = argv;
  const flags = new Set(rest.filter((a) => a.startsWith('--')));
  const positional = rest.filter((a) => !a.startsWith('--'));
  const fetchRemote = !flags.has('--offline');

  if (cmd === 'init') {
    const appRoot = process.cwd();
    const kitDir = resolveKit(null, { quiet: false });
    if (!kitDir) throw new Error('kit not available');
    const existing = readJson(path.join(appRoot, MANIFEST), null);
    const manifest = existing ?? { kit: DEFAULT_KIT_URL, synced: '', files: {}, pinned: [] };
    manifest.files ??= {};
    manifest.pinned ??= [];
    const ignore = kitConfig(kitDir).ignore ?? [];
    let copied = 0;
    for (const rel of listFiles(kitDir, ignore)) {
      const appRel = kitToAppPath(rel, manifest.pathMap);
      if (appRel === null) continue;
      const dest = path.join(appRoot, appRel);
      const kitFile = path.join(kitDir, rel);
      const kitSha = sha(kitFile);
      if (!fs.existsSync(dest)) {
        copyFile(kitFile, dest);
        copied += 1;
        manifest.files[rel] = kitSha;
      } else if (sha(dest) === kitSha) {
        manifest.files[rel] = kitSha;
      }
    }
    manifest.synced = safeHead(kitDir);
    writeManifest(appRoot, manifest);
    installHook(appRoot);
    console.log(`kit-sync: tracking ${Object.keys(manifest.files).length} files (${copied} copied). Existing app files that differ show up as conflicts on the next check; pin the ones meant to differ.`);
    return 0;
  }

  if (cmd === 'hook' && flags.has('--install')) {
    installHook(findAppRoot() ?? process.cwd());
    return 0;
  }

  const hookPayload = cmd === 'hook' ? readStdin() : null;
  if (cmd === 'hook') {
    const event = hookEvent(hookPayload);
    if (event === 'SessionStart') { sessionNotice(hookPayload); return 0; }
    if (event === 'Stop') { stopNotice(hookPayload); return 0; }
  }

  const appRoot = findAppRoot(cmd === 'hook' ? hookCwd(hookPayload) : process.cwd());
  if (!appRoot) {
    if (cmd === 'hook') return 0;
    const kitRoot = findKitRoot();
    if (kitRoot && cmd === 'check') {
      const warnings = collectEnvWarnings(kitRoot, { fetch: fetchRemote });
      if (flags.has('--json')) console.log('{}');
      else if (!warnings.length) console.log('kit-sync: kit repo and AGENTS.md are in sync.');
      printWarnings(warnings, { toStderr: flags.has('--json') });
      return 0;
    }
    console.error(`kit-sync: no ${MANIFEST} found; run "node tools/kit-sync.mjs init" first.`);
    return 2;
  }
  const manifest = readJson(path.join(appRoot, MANIFEST), {});
  const kitDir = resolveKit(manifest, { quiet: cmd === 'hook' });
  if (!kitDir) return cmd === 'hook' ? 0 : 3; // 3 = kit unreachable, distinct from errors (2)

  if (cmd === 'pin') {
    if (!positional.length) { console.error('usage: kit-sync pin <path>...'); return 2; }
    const known = [...new Set([...listFiles(kitDir, kitConfig(kitDir).ignore ?? []), ...Object.keys(manifest.files ?? {})])];
    const mapped = positional.map((p) => appToKitPath(p, manifest.pathMap, known));
    manifest.pinned = [...new Set([...(manifest.pinned ?? []), ...mapped])].sort();
    writeManifest(appRoot, manifest);
    console.log(`Pinned: ${mapped.join(', ')}`);
    return 0;
  }

  if (cmd === 'app-only') {
    if (!positional.length) { console.error('usage: kit-sync app-only <path>...'); return 2; }
    const normalized = positional.map(normalizeRel);
    manifest.appOnly = [...new Set([...(manifest.appOnly ?? []), ...normalized])].sort();
    writeManifest(appRoot, manifest);
    console.log(`Marked app-only: ${normalized.join(', ')}`);
    return 0;
  }

  if (cmd === 'candidates') {
    const candidates = findCandidates(appRoot, kitDir, manifest, { mode: 'working' });
    if (flags.has('--json')) {
      console.log(JSON.stringify(candidates, null, 2));
    } else if (!candidates.length) {
      console.log('kit-sync: no new app-kit candidates found.');
    } else {
      console.log('kit-sync: potential app-kit candidates:');
      for (const c of candidates) console.log(`- ${c.path} (${c.reason})`);
      console.log('Promote reusable code to app-kit first, or run: node tools/kit-sync.mjs app-only <path>');
    }
    return 0;
  }

  const status = computeStatus(appRoot, kitDir, manifest);
  const groups = group(status);
  const drifted = Object.keys(groups).length > 0;
  const envWarnings = collectEnvWarnings(kitDir, { fetch: fetchRemote });

  if (cmd === 'check') {
    const candidates = findCandidates(appRoot, kitDir, manifest, { mode: 'working' });
    if (flags.has('--json')) {
      console.log(JSON.stringify(groups, null, 2));
      if (candidates.length) console.error(`kit-sync: potential app-kit candidates: ${candidates.map((c) => c.path).join(', ')}`);
    } else {
      if (!drifted) console.log('kit-sync: in sync with app-kit.');
      else console.log(`kit-sync: drift from app-kit\n- ${describe(groups).join('\n- ')}\nRun: node tools/kit-sync.mjs pull | push | pin <path>`);
      if (candidates.length) {
        console.log(`kit-sync: potential app-kit candidates (promote to app-kit or run \`app-only <path>\`):\n- ${candidates.map((c) => `${c.path} (${c.reason})`).join('\n- ')}`);
      }
    }
    printWarnings(envWarnings, { toStderr: flags.has('--json') });
    return drifted && !flags.has('--soft') ? 1 : 0;
  }

  if (cmd === 'hook') {
    if (!isCommitCall(hookPayload)) return 0;
    const stagedFiles = listStagedFiles(appRoot);
    const ignore = kitConfig(kitDir).ignore ?? [];
    const kitFiles = listFiles(kitDir, ignore);
    const stagedLookalikes = stagedFiles.length
      ? lookalikes(appRoot, kitFiles, ignore, manifest.pathMap, stagedFiles)
      : [];
    const stagedCandidates = findCandidates(appRoot, kitDir, manifest, { mode: 'staged', files: stagedFiles });

    if (!drifted && !stagedLookalikes.length && !stagedCandidates.length) {
      if (envWarnings.length) emitHookContext(hookPayload, 'PreToolUse', envWarnings.join('\n'));
      return 0;
    }
    const findings = { groups, lookalikes: stagedLookalikes, candidates: stagedCandidates };
    const driftId = createHash('sha256').update(JSON.stringify(findings)).digest('hex');
    const marker = path.join(os.tmpdir(), `kit-sync-warned-${createHash('sha256').update(appRoot).digest('hex').slice(0, 12)}`);
    if (fs.existsSync(marker) && fs.readFileSync(marker, 'utf8') === driftId) {
      if (envWarnings.length && !drifted) emitHookContext(hookPayload, 'PreToolUse', envWarnings.join('\n'));
      return 0;
    }
    fs.writeFileSync(marker, driftId);
    const lines = [];
    if (drifted) {
      lines.push('app-kit drift detected before this commit (reusable files differ from the kit):');
      lines.push(...describe(groups).map((p) => `- ${p}`));
    }
    if (stagedLookalikes.length) {
      lines.push('staged files share a name with app-kit files (possible fork — prefer the kit component or fold changes into the kit):');
      lines.push(...stagedLookalikes.map((f) => `- ${f}`));
    }
    if (stagedCandidates.length) {
      lines.push('staged files look like reusable app-kit candidates (move reusable pieces to app-kit first, or run `node tools/kit-sync.mjs app-only <path>` if app-specific):');
      lines.push(...stagedCandidates.map((c) => `- ${c.path} (${c.reason})`));
    }
    lines.push(...envWarnings.map((w) => `- WARNING: ${w}`));
    lines.push('Tell the user in one sentence and offer to sync: `node tools/kit-sync.mjs pull` for kit-ahead files, `push` for app-ahead files (then they commit and push the kit clone), `pin <path>` for intended differences, or `app-only <path>` for app-specific utilities.');
    lines.push('Do not pull, push, or resolve conflicts without the user saying yes. This commit attempt was stopped once so the warning comes first: after telling the user, run the same commit again and it will go through.');
    emitHookDeny(hookPayload, lines.join('\n'));
    return 0;
  }

  if (cmd === 'pull' || cmd === 'push') {
    const takeKinds = cmd === 'pull' ? ['kit-ahead', 'missing-in-app'] : ['app-ahead'];
    if (flags.has('--force')) takeKinds.push('conflict');
    const skipped = Object.entries(status).filter(([, k]) => k === 'conflict' && !flags.has('--force')).map(([f]) => f);
    let moved = 0;
    for (const [rel, kind] of Object.entries(status)) {
      if (!takeKinds.includes(kind)) continue;
      const appRel = kitToAppPath(rel, manifest.pathMap);
      if (appRel === null) continue;
      const [from, to] = cmd === 'pull' ? [path.join(kitDir, rel), path.join(appRoot, appRel)] : [path.join(appRoot, appRel), path.join(kitDir, rel)];
      copyFile(from, to);
      manifest.files[rel] = sha(path.join(kitDir, rel));
      moved += 1;
    }
    manifest.synced = safeHead(kitDir);
    writeManifest(appRoot, manifest);
    console.log(`kit-sync ${cmd}: ${moved} file(s) copied.${skipped.length ? ` Skipped conflicts (use --force to overwrite): ${skipped.join(', ')}` : ''}`);
    if (cmd === 'push' && moved) console.log(`Review and publish the kit yourself:\n  cd ${kitDir} && git diff, then git add <changed files> && git commit -m "..." && git push`);
    printWarnings(envWarnings);
    return 0;
  }

  console.error(`kit-sync: unknown command "${cmd}"`);
  return 2;
}

function safeHead(dir) {
  try { return git(dir, 'rev-parse', 'HEAD'); } catch { return ''; }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try { process.exitCode = main(process.argv.slice(2)); } catch (err) {
    console.error(`kit-sync: ${err.message}`);
    process.exitCode = 2;
  }
}
