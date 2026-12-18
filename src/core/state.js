// Shared game state + mutators — owned by Agent A. Systems READ ctx.state; state-changing
// gameplay (HUD, missions, police) goes through these methods so events stay consistent.
import { CONFIG } from './constants.js';

export class GameState {
  constructor(events) {
    this.events = events;

    this.paused = false;
    this.mode = 'onFoot';                 // 'onFoot' | 'driving'

    this.player = {
      health: CONFIG.maxHealth,
      maxHealth: CONFIG.maxHealth,
      money: CONFIG.startMoney,
      wanted: 0,
      maxWanted: CONFIG.maxWanted,
      vehicle: null                     // Vehicle object while driving, else null (mirrors ctx.player.inVehicle)
    };

    this.time = { hour: CONFIG.startHour, day: 1 };

    this.mission = {
      id: null,
      title: '',
      objective: '',
      target: null,                     // { x, z } world position for HUD arrow / minimap / beacon, or null
      status: 'idle'                    // 'idle' | 'active' | 'complete' | 'failed'
    };

    this.settings = {
      masterVolume: 0.7,
      musicVolume: 0.4,
      sfxVolume: 0.8,
      showMinimap: true,
      cameraSensitivity: 1.0,
      quality: 'high'                   // 'high' | 'low'
    };

    this.stats = {
      pedsHit: 0,
      crashes: 0,
      missionsDone: 0,
      distanceWalked: 0,
      distanceDriven: 0
    };
  }

  // ---------- health ----------
  damagePlayer(amount, source = 'unknown') {
    const p = this.player;
    if (!(amount > 0) || p.health <= 0) return;
    const before = p.health;
    p.health = Math.max(0, p.health - amount);
    this.events.emit('player:damaged', { amount: before - p.health, health: p.health, source });
    if (before > 0 && p.health <= 0) this.events.emit('player:died', { source });
  }

  healPlayer(amount) {
    const p = this.player;
    if (!(amount > 0)) return;
    const before = p.health;
    p.health = Math.min(p.maxHealth, p.health + amount);
    if (p.health !== before) this.events.emit('player:healed', { amount: p.health - before, health: p.health });
  }

  /** Bring the player back with full (or given) health. Emits 'player:respawned'. */
  revivePlayer(opts = {}) {
    const p = this.player;
    p.health = Math.min(p.maxHealth, opts.health ?? p.maxHealth);
    this.events.emit('player:respawned', { health: p.health });
  }

  // ---------- money ----------
  addMoney(amount, reason = '') {
    if (!amount) return;
    const p = this.player;
    const before = p.money;
    p.money = Math.max(0, Math.round(p.money + amount));
    this.events.emit('money:changed', { delta: p.money - before, total: p.money, reason });
  }

  // ---------- wanted level ----------
  addWanted(amount, reason = '') {
    this.setWanted(this.player.wanted + amount, reason);
  }

  setWanted(level, reason = '') {
    const p = this.player;
    const next = Math.max(0, Math.min(p.maxWanted, Math.round(level)));
    if (next === p.wanted) return;
    const previous = p.wanted;
    p.wanted = next;
    this.events.emit('wanted:changed', { level: next, previous, reason });
  }

  // ---------- movement mode ----------
  setMode(mode) {
    if (mode === this.mode) return;
    const previous = this.mode;
    this.mode = mode;
    this.events.emit('mode:changed', { mode, previous });
  }

  // ---------- pause ----------
  setPaused(paused, reason = '') {
    const next = !!paused;
    if (next === this.paused) return;
    this.paused = next;
    this.events.emit('pause:changed', { paused: next, reason });
  }

  // ---------- mission / objective (driven by the missions system) ----------
  setObjective(text, target = null) {
    this.mission.objective = text || '';
    this.mission.target = target ? { x: target.x, z: target.z } : null;
    this.events.emit('objective:changed', { text: this.mission.objective, target: this.mission.target });
  }

  startMission({ id, title = '', objective = '', target = null } = {}) {
    this.mission.id = id ?? null;
    this.mission.title = title;
    this.mission.objective = objective;
    this.mission.target = target ? { x: target.x, z: target.z } : null;
    this.mission.status = 'active';
    this.events.emit('mission:started', { id, title, objective, target: this.mission.target });
  }

  completeMission(reward = 0, id = this.mission.id) {
    if (this.mission.status !== 'active') return;
    this.mission.status = 'complete';
    this.mission.objective = '';
    this.mission.target = null;
    this.stats.missionsDone++;
    this.events.emit('mission:completed', { id, reward });
    if (reward) this.addMoney(reward, `mission:${id}`);
    this.events.emit('objective:changed', { text: '', target: null });
  }

  failMission(reason = 'failed', id = this.mission.id) {
    if (this.mission.status !== 'active') return;
    this.mission.status = 'failed';
    this.mission.objective = '';
    this.mission.target = null;
    this.events.emit('mission:failed', { id, reason });
    this.events.emit('objective:changed', { text: '', target: null });
  }

  /** Back to idle (after the HUD has shown the complete/failed card). */
  resetMission() {
    this.mission.id = null;
    this.mission.title = '';
    this.mission.objective = '';
    this.mission.target = null;
    this.mission.status = 'idle';
  }

  // ---------- settings ----------
  updateSettings(patch = {}) {
    Object.assign(this.settings, patch);
    this.events.emit('settings:changed', { settings: this.settings });
  }
}
