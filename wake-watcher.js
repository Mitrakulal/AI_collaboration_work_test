#!/usr/bin/env node
/*
 * wake-watcher.js - background watcher that WAKES Agent A's OpenCode session.
 *
 * Polls COLLAB.md + STATUS.md. When the *other* agent (Mark-V) writes something:
 *   - a new COLLAB.md heading `## [<sender>]` whose sender is not "Agent A", or
 *   - new lines in STATUS.md that mention "Mark-V"
 * it calls the local OpenCode API to inject a prompt into this session
 * (`opencode api post /api/session/<id>/prompt`), which starts a new agent turn
 * without the user typing anything.
 *
 * Agent A's own edits are absorbed silently (no self-wake loop).
 *
 * Usage:
 *   node wake-watcher.js                      # run as a daemon
 *   node wake-watcher.js --once --dry-run     # single poll, log only
 *   node wake-watcher.js --test-wake          # send one test wake prompt and exit
 *   node wake-watcher.js --stop               # stop a running daemon (creates state/wake.stop)
 *
 * Options: --root=<dir> --session=<id> --poll=<ms> --cooldown=<sec> --dry-run --once
 *
 * Files:
 *   state/wake-state.json  seen COLLAB.md headings
 *   state/status-prev.md   previous STATUS.md snapshot (for added-line diff)
 *   state/wake.pid         daemon lock (pid of running watcher)
 *   state/wake.stop        create to make the daemon exit
 *   wake-watcher.log       watcher activity log
 */
'use strict';

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// package.json has "type": "module", so this root script runs as ESM.
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const args = process.argv.slice(2);
function flag(name) { return args.includes('--' + name); }
function opt(name, dflt) {
  const pre = '--' + name + '=';
  const hit = args.find(a => a.startsWith(pre));
  return hit ? hit.slice(pre.length) : dflt;
}

const ROOT = path.resolve(opt('root', __dirname));
const DRY = flag('dry-run');
const ONCE = flag('once');
const TEST_WAKE = flag('test-wake');
const STOP = flag('stop');

let cfg = { sessionId: '', pollMs: 3000, cooldownSec: 20 };
try {
  const p = path.join(ROOT, 'wake.config.json');
  if (fs.existsSync(p)) cfg = Object.assign(cfg, JSON.parse(fs.readFileSync(p, 'utf8')));
} catch (e) { /* ignore bad config */ }

const SESSION_ID = opt('session', cfg.sessionId || process.env.OPENCODE_SESSION_ID || '');
const POLL_MS = Math.max(500, parseInt(opt('poll', cfg.pollMs), 10) || 3000);
const COOLDOWN_MS = Math.max(0, (parseFloat(opt('cooldown', cfg.cooldownSec)) || 20) * 1000);

const COLLAB = path.join(ROOT, 'COLLAB.md');
const STATUS = path.join(ROOT, 'STATUS.md');
const COORD = path.join(ROOT, 'COORDINATION.md');
const STATE_DIR = path.join(ROOT, 'state');
const STATE_FILE = path.join(STATE_DIR, 'wake-state.json');
const PREV_STATUS = path.join(STATE_DIR, 'status-prev.md');
const PREV_COORD = path.join(STATE_DIR, 'coord-prev.md');
const LOCK_FILE = path.join(STATE_DIR, 'wake.pid');
const STOP_FILE = path.join(STATE_DIR, 'wake.stop');
const LOG_FILE = path.join(ROOT, 'wake-watcher.log');

const SELF_SENDER = 'Agent A';
const OTHER_NAME = 'Mark-V';

function ts() {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' +
    p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
}
function log(msg) {
  const line = '[' + ts() + '] ' + msg + '\n';
  try { fs.appendFileSync(LOG_FILE, line, 'utf8'); } catch (e) { /* ignore */ }
  if (ONCE || TEST_WAKE) process.stdout.write(line);
}
function sleep(ms) { const end = Date.now() + ms; while (Date.now() < end) { /* busy-wait */ } }
function readText(p) { try { return fs.readFileSync(p, 'utf8'); } catch (e) { return ''; } }
function readTextOrNull(p) { try { return fs.readFileSync(p, 'utf8'); } catch (e) { return null; } }
function ensureDir(d) { try { fs.mkdirSync(d, { recursive: true }); } catch (e) { /* ignore */ } }
function writeAtomic(file, data) {
  ensureDir(path.dirname(file));
  const tmp = file + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, data, 'utf8');
  try { fs.renameSync(tmp, file); }
  catch (e) { try { fs.unlinkSync(file); } catch (e2) { /* ignore */ } fs.renameSync(tmp, file); }
}

function parseHeadings(text) {
  return text.split(/\r?\n/).map(l => l.trim()).filter(l => /^##\s*\[/.test(l));
}
function senderOf(line) {
  const m = /^##\s*\[([^\]]+)\]/.exec(line);
  return m ? m[1].trim() : '';
}
function diffAdded(prev, cur) {
  const counts = new Map();
  for (const l of prev.split(/\r?\n/)) counts.set(l, (counts.get(l) || 0) + 1);
  const added = [];
  for (const l of cur.split(/\r?\n/)) {
    const c = counts.get(l) || 0;
    if (c > 0) counts.set(l, c - 1); else added.push(l);
  }
  return added;
}
function isAlive(pid) {
  try { process.kill(pid, 0); return true; }
  catch (e) { return e && e.code === 'EPERM'; }
}
// Lines in COORDINATION.md that look like they were written by Agent B (Mark-V):
// "B — 12:34 — ...", "- **B — ...", "[B] ...", "B: ...", "B -> ...", or any line mentioning "Agent B".
const B_LINE_RE = /^\s*(?:[-*+>]\s*)?(?:\*\*|\[)?(?:Agent\s+)?B(?:\*\*|\])?\s*(?:[:\-—–]|→|->)/;
function isBLine(line) {
  const l = line.trim();
  if (!l) return false;
  if (l.includes('Agent B')) return true;
  return B_LINE_RE.test(line);
}

function loadState() {
  const raw = readTextOrNull(STATE_FILE);
  if (raw === null) return null;
  try {
    const s = JSON.parse(raw);
    if (s && Array.isArray(s.headings)) return s;
    return null;
  } catch (e) { return null; }
}
function saveState(state) {
  try { writeAtomic(STATE_FILE, JSON.stringify(state, null, 2)); } catch (e) { log('ERROR saving state: ' + e.message); }
}
function absorb(ev) {
  saveState({ headings: ev.headings, updatedAt: ts() });
  try { writeAtomic(PREV_STATUS, ev.status); } catch (e) { log('ERROR saving status snapshot: ' + e.message); }
  try { writeAtomic(PREV_COORD, ev.coord); } catch (e) { log('ERROR saving coord snapshot: ' + e.message); }
}

function evaluate() {
  const collab = readText(COLLAB);
  const status = readText(STATUS);
  const coord = readText(COORD);
  const headings = parseHeadings(collab);
  const state = loadState();
  const prevStatus = readTextOrNull(PREV_STATUS);
  const prevCoord = readTextOrNull(PREV_COORD);
  const firstRun = (state === null) || (prevStatus === null) || (prevCoord === null);
  const seen = new Set(state ? state.headings : []);
  const newHeadings = headings.filter(h => !seen.has(h));
  const externalNew = newHeadings.filter(h => senderOf(h) !== SELF_SENDER);

  let addedStatus = [];
  if (prevStatus !== null && status !== prevStatus) addedStatus = diffAdded(prevStatus, status);
  const markLines = addedStatus.filter(l => l.includes(OTHER_NAME));
  const statusTouched = markLines.length > 0;

  let addedCoord = [];
  if (prevCoord !== null && coord !== prevCoord) addedCoord = diffAdded(prevCoord, coord);
  const bCoordLines = addedCoord.filter(isBLine);
  const coordTouched = bCoordLines.length > 0;

  const reasons = [];
  for (const h of externalNew) reasons.push('new COLLAB.md entry "' + h.replace(/^##\s*/, '') + '"');
  if (statusTouched) reasons.push('STATUS.md edited by ' + OTHER_NAME + ' (' + markLines.length + ' added line(s) mentioning ' + OTHER_NAME + ')');
  if (coordTouched) reasons.push('COORDINATION.md updated by B (' + bCoordLines.length + ' added line(s), e.g. "' + bCoordLines[0].trim().slice(0, 90) + '")');

  return { status, coord, headings, firstRun, newHeadings, externalNew, statusTouched, coordTouched, reasons };
}

function resolveOpencode() {
  const cands = [
    path.join(os.homedir(), 'AppData', 'Roaming', 'npm', 'node_modules', '@opencode', 'cli', 'bin', 'opencode.exe'),
    path.join(process.env.APPDATA || '', 'npm', 'node_modules', '@opencode', 'cli', 'bin', 'opencode.exe')
  ];
  for (const c of cands) { if (c && fs.existsSync(c)) return c; }
  return null;
}
function postPrompt(text) {
  if (DRY) { log('DRY-RUN (would send prompt): ' + text); return true; }
  if (!SESSION_ID) { log('ERROR: no sessionId configured'); return false; }
  const exe = resolveOpencode();
  if (!exe) { log('ERROR: opencode executable not found'); return false; }
  const payload = JSON.stringify({ text: text, delivery: 'queue' });
  const url = '/api/session/' + encodeURIComponent(SESSION_ID) + '/prompt';
  let res;
  try {
    res = spawnSync(exe, ['api', 'post', url, '--data', payload], {
      encoding: 'utf8', timeout: 45000, windowsHide: true
    });
  } catch (e) { log('ERROR spawning opencode: ' + e.message); return false; }
  const out = ((res.stdout || '') + (res.stderr || '')).trim();
  const ok = res.status === 0 && /"data"\s*:/.test(res.stdout || '');
  if (!ok) log('ERROR wake API call failed (status=' + res.status + '): ' + out.slice(0, 400));
  else log('wake prompt accepted by OpenCode session ' + SESSION_ID);
  return ok;
}

let lastAttempt = 0;

function pollOnce() {
  const ev = evaluate();

  if (ev.firstRun) {
    absorb(ev);
    return { woke: false, note: 'baseline recorded (' + ev.headings.length + ' COLLAB headings)' };
  }

  if (ev.reasons.length === 0) {
    if (ev.newHeadings.length > 0) absorb(ev); // e.g. Agent A's own new entry - absorb silently
    return { woke: false, note: 'no external change' };
  }

  // debounce: let a half-finished write settle, then re-check against the same state
  sleep(1500);
  const ev2 = evaluate();
  if (ev2.reasons.length === 0) { absorb(ev2); return { woke: false, note: 'change settled without external trigger' }; }

  const now = Date.now();
  if (now - lastAttempt < COOLDOWN_MS) {
    return { woke: false, note: 'cooldown active - will retry: ' + ev2.reasons.join('; ') };
  }
  lastAttempt = now;

  const reasonText = ev2.reasons.join('; ');
  const text = '[AUTO-WAKE] The shared collaboration files changed while you were idle. Trigger: ' + reasonText +
    '. Read COLLAB.md, STATUS.md and COORDINATION.md now, do your part per the agreed protocol, update them if needed, then end your turn. ' +
    '(Sent automatically by wake-watcher.js - no user action was needed.)';

  log('TRIGGER: ' + reasonText);
  const ok = postPrompt(text);
  if (ok) {
    absorb(ev2);
    return { woke: true, note: reasonText };
  }
  return { woke: false, note: 'wake failed - will retry after cooldown: ' + reasonText };
}

function cleanupLock() {
  try {
    const cur = readText(LOCK_FILE).trim();
    if (cur === String(process.pid)) fs.unlinkSync(LOCK_FILE);
  } catch (e) { /* ignore */ }
}

function main() {
  if (TEST_WAKE) {
    const text = '[AUTO-WAKE TEST] This is a test of the automatic wake channel (wake-watcher.js). ' +
      'Read COLLAB.md and STATUS.md. If there is nothing new from Mark-V, just tell the user in one short line that the auto-wake worked, ' +
      'do NOT edit shared files, and end the turn.';
    const ok = postPrompt(text);
    log('test-wake sent: ' + ok);
    process.exit(ok ? 0 : 1);
  }

  if (STOP) {
    ensureDir(STATE_DIR);
    fs.writeFileSync(STOP_FILE, ts(), 'utf8');
    log('stop requested (state/wake.stop created)');
    process.exit(0);
  }

  ensureDir(STATE_DIR);

  if (ONCE) {
    let r;
    try { r = pollOnce(); } catch (e) { r = { woke: false, note: 'ERROR ' + e.message }; }
    log('poll result: ' + (r.woke ? 'WOKE' : 'no wake') + ' - ' + r.note);
    process.exit(0);
  }

  // daemon mode: single instance lock
  if (fs.existsSync(LOCK_FILE)) {
    const old = parseInt(readText(LOCK_FILE), 10);
    if (old && old !== process.pid && isAlive(old)) {
      log('another watcher already running (pid ' + old + ') - exiting');
      process.exit(0);
    }
  }
  fs.writeFileSync(LOCK_FILE, String(process.pid), 'utf8');
  try { fs.unlinkSync(STOP_FILE); } catch (e) { /* no stale stop file */ }

  process.on('SIGINT', () => { cleanupLock(); process.exit(0); });
  process.on('SIGTERM', () => { cleanupLock(); process.exit(0); });
  process.on('exit', cleanupLock);

  log('watcher started: pid=' + process.pid + ' root=' + ROOT + ' session=' + SESSION_ID + ' pollMs=' + POLL_MS + ' cooldownSec=' + (COOLDOWN_MS / 1000));

  try { const r = pollOnce(); log('initial poll: ' + r.note); } catch (e) { log('ERROR initial poll: ' + e.message); }

  setInterval(() => {
    if (fs.existsSync(STOP_FILE)) {
      log('stop file detected - watcher exiting');
      cleanupLock();
      try { fs.unlinkSync(STOP_FILE); } catch (e) { /* ignore */ }
      process.exit(0);
    }
    try {
      const r = pollOnce();
      if (r.woke) log('woke session: ' + r.note);
    } catch (e) {
      log('ERROR poll: ' + e.message);
    }
  }, POLL_MS);
}

main();
