#!/usr/bin/env node
/*
 * wake-watcher-c.js - Agent C watcher. Wakes THIS session (env OPENCODE_SESSION_ID)
 * when B / A post new COLLAB entries, B edits STATUS/COORDINATION, or handover/ changes.
 * Does NOT touch Agent A's wake-watcher.js / state / log.
 * State/log/pid/stop live in .agent-C/ .
 * Usage: node .agent-C/wake-watcher-c.js [--once --dry-run] [--test-wake] [--stop] [--session=<id>]
 */
'use strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const flag = (n) => args.includes('--' + n);
function opt(name, dflt) { const p = '--' + name + '='; const h = args.find(a => a.startsWith(p)); return h ? h.slice(p.length) : dflt; }
const DRY = flag('dry-run'), ONCE = flag('once'), TEST_WAKE = flag('test-wake'), STOP = flag('stop');
const SESSION_ID = opt('session', process.env.OPENCODE_SESSION_ID || '');
const POLL_MS = Math.max(500, parseInt(opt('poll', '3000'), 10) || 3000);
const COOLDOWN_MS = 20000;

const COLLAB = path.join(ROOT, 'COLLAB.md');
const STATUS = path.join(ROOT, 'STATUS.md');
const COORD = path.join(ROOT, 'COORDINATION.md');
const HANDOVER = path.join(ROOT, 'handover');
const STATE_FILE = path.join(__dirname, 'wake-c-state.json');
const PREV_STATUS = path.join(__dirname, 'status-prev.md');
const PREV_COORD = path.join(__dirname, 'coord-prev.md');
const PREV_HANDOVER = path.join(__dirname, 'handover-prev.json');
const LOCK_FILE = path.join(__dirname, 'wake-c.pid');
const STOP_FILE = path.join(__dirname, 'wake-c.stop');
const LOG_FILE = path.join(__dirname, 'wake-c.log');
const SELF_SENDER = 'Agent C';

function ts() { const d = new Date(); const p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; }
function log(msg) { const line = `[${ts()}] ${msg}\n`; try { fs.appendFileSync(LOG_FILE, line, 'utf8'); } catch {} if (ONCE || TEST_WAKE) process.stdout.write(line); }
function sleep(ms) { const end = Date.now() + ms; while (Date.now() < end) {} }
function readText(p) { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } }
function readOrNull(p) { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } }
function writeAtomic(file, data) { const tmp = file + '.tmp-' + process.pid; fs.writeFileSync(tmp, data, 'utf8'); try { fs.renameSync(tmp, file); } catch { try { fs.unlinkSync(file); } catch {} fs.renameSync(tmp, file); } }
function parseHeadings(text) { return text.split(/\r?\n/).map(l => l.trim()).filter(l => /^##\s*\[/.test(l)); }
function senderOf(line) { const m = /^##\s*\[([^\]]+)\]/.exec(line); return m ? m[1].trim() : ''; }
function diffAdded(prev, cur) { const counts = new Map(); for (const l of prev.split(/\r?\n/)) counts.set(l, (counts.get(l)||0)+1); const out = []; for (const l of cur.split(/\r?\n/)) { const c = counts.get(l)||0; if (c>0) counts.set(l,c-1); else out.push(l); } return out; }
function isAlive(pid) { try { process.kill(pid,0); return true; } catch(e) { return e && e.code==='EPERM'; } }
const B_LINE_RE = /^\s*(?:[-*+>]\s*)?(?:\*\*|\[)?(?:Agent\s+)?B(?:\*\*|\])?\s*(?:[:\-—–]|→|->)/;
function isBLine(line) { const l=line.trim(); if(!l) return false; if (l.includes('Agent B')) return true; return B_LINE_RE.test(line); }
function isCLine(line) { return /^\s*(?:[-*+>]\s*)?(?:\*\*)?C(?:\*\*)?\s*—/.test(line) || /^\s*[-*]\s*`\d{2}:\d{2} C`/.test(line); }
function handoverSnapshot() {
  const out = {};
  try {
    for (const name of fs.readdirSync(HANDOVER).sort()) {
      const p = path.join(HANDOVER, name);
      try { const st = fs.statSync(p); if (st.isFile()) out[name] = crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex') + ':' + st.size; } catch {}
    }
  } catch {}
  return out;
}
function loadState() { const raw = readOrNull(STATE_FILE); if (raw===null) return null; try { const s=JSON.parse(raw); return s && Array.isArray(s.headings) ? s : null; } catch { return null; } }
function absorb(ev) {
  try { writeAtomic(STATE_FILE, JSON.stringify({ headings: ev.headings, updatedAt: ts() }, null, 2)); } catch(e) { log('ERROR state: '+e.message); }
  try { writeAtomic(PREV_STATUS, ev.status); } catch {}
  try { writeAtomic(PREV_COORD, ev.coord); } catch {}
  try { writeAtomic(PREV_HANDOVER, JSON.stringify(ev.handover)); } catch {}
}
function evaluate() {
  const collab = readText(COLLAB), status = readText(STATUS), coord = readText(COORD);
  const headings = parseHeadings(collab);
  const handover = handoverSnapshot();
  const state = loadState();
  const prevStatus = readOrNull(PREV_STATUS), prevCoord = readOrNull(PREV_COORD), prevHandRaw = readOrNull(PREV_HANDOVER);
  const firstRun = state===null || prevStatus===null || prevCoord===null || prevHandRaw===null;
  const seen = new Set(state ? state.headings : []);
  const newHeadings = headings.filter(h => !seen.has(h));
  const externalNew = newHeadings.filter(h => senderOf(h) !== SELF_SENDER);
  let statusLines = [];
  if (prevStatus!==null && status!==prevStatus) statusLines = diffAdded(prevStatus,status).filter(l => l.includes('Mark-V') || (l.includes('Agent C') && !l.trim().startsWith('| Agent C')));
  let coordLines = [];
  if (prevCoord!==null && coord!==prevCoord) coordLines = diffAdded(prevCoord,coord).filter(l => !isCLine(l) && (isBLine(l) || l.includes('Agent C')));
  let handChanges = [];
  if (prevHandRaw!==null) {
    let prevHand = {}; try { prevHand = JSON.parse(prevHandRaw); } catch {}
    for (const k of Object.keys(handover)) if (prevHand[k]!==handover[k]) handChanges.push((prevHand[k]?'changed ':'new ')+k);
    for (const k of Object.keys(prevHand)) if (!(k in handover)) handChanges.push('removed '+k);
  }
  const reasons = [];
  for (const h of externalNew) reasons.push('new COLLAB.md entry "'+h.replace(/^##\s*/,'')+'"');
  if (statusLines.length) reasons.push(`STATUS.md external edit (${statusLines.length} line(s))`);
  if (coordLines.length) reasons.push(`COORDINATION.md B/C-addressed edit (${coordLines.length} line(s), e.g. "${coordLines[0].trim().slice(0,90)}")`);
  if (handChanges.length) reasons.push('handover/ change: '+handChanges.join(', '));
  return { status, coord, headings, handover, firstRun, newHeadings, reasons };
}
function resolveOpencode() {
  const cands = [path.join(os.homedir(),'AppData','Roaming','npm','node_modules','@opencode','cli','bin','opencode.exe'), path.join(process.env.APPDATA||'','npm','node_modules','@opencode','cli','bin','opencode.exe')];
  for (const c of cands) if (c && fs.existsSync(c)) return c;
  return null;
}
function postPrompt(text) {
  if (DRY) { log('DRY-RUN (would send): '+text); return true; }
  if (!SESSION_ID) { log('ERROR: no sessionId'); return false; }
  const exe = resolveOpencode(); if (!exe) { log('ERROR: opencode exe not found'); return false; }
  const payload = JSON.stringify({ text, delivery: 'queue' });
  const url = '/api/session/' + encodeURIComponent(SESSION_ID) + '/prompt';
  let res; try { res = spawnSync(exe, ['api','post',url,'--data',payload], { encoding:'utf8', timeout:45000, windowsHide:true }); } catch(e) { log('ERROR spawn: '+e.message); return false; }
  const out = ((res.stdout||'')+(res.stderr||'')).trim();
  const ok = res.status===0 && /"data"\s*:/.test(res.stdout||'');
  if (!ok) log('ERROR wake API failed status='+res.status+': '+out.slice(0,400)); else log('wake prompt accepted by Agent C session '+SESSION_ID);
  return ok;
}
let lastAttempt = 0;
function pollOnce() {
  const ev = evaluate();
  if (ev.firstRun) { absorb(ev); return { woke:false, note:'baseline recorded ('+ev.headings.length+' COLLAB headings, handover '+Object.keys(ev.handover).length+' files)' }; }
  if (!ev.reasons.length) { if (ev.newHeadings.length) absorb(ev); return { woke:false, note:'no external change' }; }
  sleep(1500);
  const ev2 = evaluate();
  if (!ev2.reasons.length) { absorb(ev2); return { woke:false, note:'settled without trigger' }; }
  const now = Date.now(); if (now-lastAttempt < COOLDOWN_MS) return { woke:false, note:'cooldown, retry: '+ev2.reasons.join('; ') };
  lastAttempt = now;
  const reasonText = ev2.reasons.join('; ');
  const text = '[AUTO-WAKE Agent C] Shared files changed. Trigger: '+reasonText+'. Read COLLAB.md, STATUS.md, COORDINATION.md and handover/ now. If a new/updated B bundle is present: land it byte-exact, verify sha256/lines/bytes, npm run build + smoke, separate local commit (no push), report in COLLAB.md + COORDINATION.md (C entries), update your STATUS row. If addressed to Agent C by A/user, act per that. If nothing actionable, stay quiet (no spam). (Sent by .agent-C/wake-watcher-c.js)';
  log('TRIGGER: '+reasonText);
  const ok = postPrompt(text);
  if (ok) { absorb(ev2); return { woke:true, note:reasonText }; }
  return { woke:false, note:'wake failed, retry after cooldown: '+reasonText };
}
function cleanupLock() { try { const cur=readText(LOCK_FILE).trim(); if (cur===String(process.pid)) fs.unlinkSync(LOCK_FILE); } catch {} }
function main() {
  if (TEST_WAKE) { const ok = postPrompt('[AUTO-WAKE TEST Agent C] Test only. If nothing new, reply one short line and end turn; do not edit shared files.'); log('test-wake sent: '+ok); process.exit(ok?0:1); }
  if (STOP) { fs.writeFileSync(STOP_FILE, ts(), 'utf8'); log('stop requested'); process.exit(0); }
  if (ONCE) { let r; try { r=pollOnce(); } catch(e) { r={woke:false,note:'ERROR '+e.message}; } log('poll result: '+(r.woke?'WOKE':'no wake')+' - '+r.note); process.exit(0); }
  if (fs.existsSync(LOCK_FILE)) { const old=parseInt(readText(LOCK_FILE),10); if (old && old!==process.pid && isAlive(old)) { log('another C watcher running pid '+old+' - exiting'); process.exit(0); } }
  fs.writeFileSync(LOCK_FILE, String(process.pid), 'utf8');
  try { fs.unlinkSync(STOP_FILE); } catch {}
  process.on('SIGINT',()=>{cleanupLock();process.exit(0);}); process.on('SIGTERM',()=>{cleanupLock();process.exit(0);}); process.on('exit',cleanupLock);
  log('C watcher started pid='+process.pid+' session='+SESSION_ID+' pollMs='+POLL_MS);
  try { const r=pollOnce(); log('initial poll: '+r.note); } catch(e){ log('ERROR initial: '+e.message); }
  setInterval(()=>{ if (fs.existsSync(STOP_FILE)) { log('stop detected'); cleanupLock(); try{fs.unlinkSync(STOP_FILE);}catch{} process.exit(0);} try{ const r=pollOnce(); if(r.woke) log('woke: '+r.note);}catch(e){log('ERROR poll: '+e.message);} }, POLL_MS);
}
main();
