// HUD system (Agent B) — contract COORDINATION.md §11.
// Everything lives in #ui-root: health, money, wanted stars, clock, objective +
// target marker, minimap, toasts, mission cards, WASTED/BUSTED overlays,
// pause/settings menu, controls help, speed readout while driving.
// ignorePause: true so the menu works while state.paused; timers use realDt.
import './hud.css';

const MAP_VIEW_M = 170; // metres shown across the minimap diameter

export default {
  name: 'hud',
  priority: 70,
  ignorePause: true,

  init(ctx) {
    const { state, events, input } = ctx;
    const root = document.getElementById('ui-root') || document.body;

    const el = document.createElement('div');
    el.className = 'hud';
    el.innerHTML = `
      <div class="hud-topright">
        <div class="hud-stars" aria-label="Wanted level"></div>
        <div class="hud-money">$0</div>
        <div class="hud-clock">19:15</div>
        <div class="hud-health"><div class="hud-health-fill"></div></div>
      </div>
      <div class="hud-objective" hidden>
        <div class="hud-objective-title"></div>
        <div class="hud-objective-text"></div>
      </div>
      <div class="hud-marker" hidden><span class="hud-marker-diamond"></span><span class="hud-marker-dist"></span></div>
      <canvas class="hud-minimap" width="184" height="184"></canvas>
      <div class="hud-speed" hidden><span class="hud-speed-num">0</span><span class="hud-speed-unit">km/h</span></div>
      <div class="hud-toast" hidden></div>
      <div class="hud-card" hidden>
        <div class="hud-card-kicker"></div>
        <div class="hud-card-title"></div>
        <div class="hud-card-sub"></div>
      </div>
      <div class="hud-bigcard" hidden><div class="hud-bigcard-text"></div></div>
      <div class="hud-pause" hidden data-interactive>
        <div class="hud-pause-panel">
          <div class="hud-pause-title">SOLMARIS<span>NEON TIDE</span></div>
          <button class="hud-btn hud-resume" type="button">Resume</button>
          <div class="hud-settings">
            <label>Master volume <input type="range" min="0" max="100" data-set="masterVolume"></label>
            <label>Music volume <input type="range" min="0" max="100" data-set="musicVolume"></label>
            <label>SFX volume <input type="range" min="0" max="100" data-set="sfxVolume"></label>
            <label>Camera sensitivity <input type="range" min="40" max="220" data-set="cameraSensitivity"></label>
            <label class="hud-check">Show minimap <input type="checkbox" data-set="showMinimap"></label>
            <label>Quality
              <select data-set="quality"><option value="high">High</option><option value="low">Low</option></select>
            </label>
          </div>
          <div class="hud-controls">
            <div><b>W A S D</b> move / drive</div><div><b>Shift</b> run</div>
            <div><b>Space</b> jump / handbrake</div><div><b>F / E</b> enter / exit car</div>
            <div><b>H</b> horn</div><div><b>C</b> camera</div>
            <div><b>R</b> reset car</div><div><b>Esc / P</b> pause</div>
            <div><b>Mouse</b> look (click to capture)</div>
          </div>
        </div>
      </div>`;
    root.appendChild(el);

    const q = (s) => el.querySelector(s);
    const starsEl = q('.hud-stars');
    const moneyEl = q('.hud-money');
    const clockEl = q('.hud-clock');
    const healthFill = q('.hud-health-fill');
    const objectiveEl = q('.hud-objective');
    const objectiveTitle = q('.hud-objective-title');
    const objectiveText = q('.hud-objective-text');
    const markerEl = q('.hud-marker');
    const markerDist = q('.hud-marker-dist');
    const minimap = q('.hud-minimap');
    const mapCtx = minimap.getContext('2d');
    const speedEl = q('.hud-speed');
    const speedNum = q('.hud-speed-num');
    const toastEl = q('.hud-toast');
    const cardEl = q('.hud-card');
    const cardKicker = q('.hud-card-kicker');
    const cardTitle = q('.hud-card-title');
    const cardSub = q('.hud-card-sub');
    const bigCardEl = q('.hud-bigcard');
    const bigCardText = q('.hud-bigcard-text');
    const pauseEl = q('.hud-pause');

    // ---- cached render state (only touch DOM when values change) ----
    let lastHealth = -1, lastMoney = null, lastWanted = -1, lastClock = '';
    let lastObjective = null, lastSpeed = -1, lastDriving = null;
    let toastTimer = 0, cardTimer = 0, bigCardTimer = 0, mapTimer = 0;
    let pauseOpen = false;
    const unsub = [];
    const tmpV = new ctx.THREE.Vector3();
    const tmpDir = new ctx.THREE.Vector3();
    const tmpCamDir = new ctx.THREE.Vector3();

    function renderStars(level) {
      let s = '';
      for (let i = 0; i < state.player.maxWanted; i++) {
        s += `<span class="${i < level ? 'on' : 'off'}">★</span>`;
      }
      starsEl.innerHTML = s;
      starsEl.style.visibility = level > 0 ? 'visible' : 'hidden';
    }

    function showToast(text, kind = 'info') {
      toastEl.textContent = text;
      toastEl.className = `hud-toast hud-toast-${kind}`;
      toastEl.hidden = false;
      toastTimer = 3.2;
    }

    function showCard(kicker, title, sub = '', seconds = 3) {
      cardKicker.textContent = kicker;
      cardTitle.textContent = title;
      cardSub.textContent = sub;
      cardEl.hidden = false;
      cardTimer = seconds;
    }

    function showBigCard(text, cls) {
      bigCardText.textContent = text;
      bigCardEl.className = `hud-bigcard ${cls}`;
      bigCardEl.hidden = false;
      bigCardTimer = 2.5;
      input.lockBlocked = true;
      input.exitPointerLock?.();
    }

    function syncSettingsInputs() {
      const s = state.settings;
      for (const inputEl of pauseEl.querySelectorAll('[data-set]')) {
        const key = inputEl.dataset.set;
        if (inputEl.type === 'checkbox') inputEl.checked = !!s[key];
        else if (inputEl.tagName === 'SELECT') inputEl.value = s[key];
        else inputEl.value = Math.round((s[key] ?? 0) * 100);
      }
    }

    function setPause(open) {
      pauseOpen = open;
      pauseEl.hidden = !open;
      if (open) {
        syncSettingsInputs();
        input.lockBlocked = true;
        input.exitPointerLock?.();
        state.setPaused(true, 'hud');
      } else {
        input.lockBlocked = false;
        state.setPaused(false, 'hud');
        input.requestPointerLock?.();
      }
    }

    q('.hud-resume').addEventListener('click', () => setPause(false));
    for (const inputEl of pauseEl.querySelectorAll('[data-set]')) {
      inputEl.addEventListener('input', () => {
        const key = inputEl.dataset.set;
        let value;
        if (inputEl.type === 'checkbox') value = inputEl.checked;
        else if (inputEl.tagName === 'SELECT') value = inputEl.value;
        else value = Number(inputEl.value) / 100;
        state.updateSettings({ [key]: value });
      });
    }

    unsub.push(events.on('hud:toast', ({ text, kind }) => showToast(text, kind)));
    unsub.push(events.on('mission:started', ({ title, objective }) =>
      showCard('MISSION', title || 'New mission', objective || '')));
    unsub.push(events.on('mission:completed', ({ reward }) =>
      showCard('MISSION PASSED', reward ? `+$${reward}` : 'Complete', '', 3.5)));
    unsub.push(events.on('mission:failed', ({ reason }) =>
      showCard('MISSION FAILED', reason || 'Failed', '', 3.5)));
    unsub.push(events.on('player:died', () => showBigCard('WASTED', 'hud-wasted')));
    unsub.push(events.on('police:busted', () => showBigCard('BUSTED', 'hud-busted')));
    unsub.push(events.on('wanted:evaded', () => showToast('You lost the police', 'success')));
    unsub.push(events.on('money:changed', ({ delta, total }) => {
      if (delta > 0) showToast(`+$${delta}`, 'success');
      lastMoney = null; // force refresh below
      void total;
    }));

    function drawMinimap() {
      if (!state.settings.showMinimap) { minimap.style.display = 'none'; return; }
      minimap.style.display = '';
      const p = ctx.player?.position;
      const px = p ? p.x : 0, pz = p ? p.z : 0;
      const size = minimap.width, half = size / 2;
      const scale = size / MAP_VIEW_M;
      const g = mapCtx;
      g.clearRect(0, 0, size, size);
      g.save();
      g.beginPath(); g.arc(half, half, half - 2, 0, Math.PI * 2); g.clip();
      g.fillStyle = 'rgba(10,16,34,0.82)';
      g.fillRect(0, 0, size, size);

      const toMapX = (x) => half + (x - px) * scale;
      const toMapY = (z) => half + (z - pz) * scale; // +Z (south) is down, north up

      // blocks
      const blocks = ctx.world?.blocks;
      if (blocks) {
        g.fillStyle = 'rgba(56,232,255,0.10)';
        const bw = 60 * scale;
        for (const b of blocks) {
          const x = toMapX(b.cx) - bw / 2, y = toMapY(b.cz) - bw / 2;
          if (x + bw < 0 || y + bw < 0 || x > size || y > size) continue;
          g.fillRect(x, y, bw, bw);
        }
      }
      // roads
      const roads = ctx.world?.roads;
      if (roads) {
        g.strokeStyle = 'rgba(244,241,232,0.28)';
        g.lineWidth = Math.max(2, 12 * scale);
        g.beginPath();
        for (const x of roads.xs) { const mx = toMapX(x); g.moveTo(mx, 0); g.lineTo(mx, size); }
        for (const z of roads.zs) { const my = toMapY(z); g.moveTo(0, my); g.lineTo(size, my); }
        g.stroke();
      }
      // vehicles
      const list = ctx.vehicles?.list;
      if (list) {
        for (const v of list) {
          if (!v.position || v.isPlayer) continue;
          const x = toMapX(v.position.x), y = toMapY(v.position.z);
          if (x < 0 || y < 0 || x > size || y > size) continue;
          g.fillStyle = v.isPolice ? '#ff3d9a' : 'rgba(244,241,232,0.75)';
          g.beginPath(); g.arc(x, y, v.isPolice ? 3.4 : 2.4, 0, Math.PI * 2); g.fill();
        }
      }
      // mission target blip
      const target = state.mission.target;
      if (target) {
        const x = toMapX(target.x), y = toMapY(target.z);
        const cx = Math.max(8, Math.min(size - 8, x));
        const cy = Math.max(8, Math.min(size - 8, y));
        const pulse = 4 + Math.sin(ctx.time.realElapsed * 5) * 1.4;
        g.fillStyle = '#ffb84d';
        g.beginPath(); g.arc(cx, cy, pulse, 0, Math.PI * 2); g.fill();
        g.strokeStyle = 'rgba(255,184,77,0.6)'; g.lineWidth = 1.5;
        g.beginPath(); g.arc(cx, cy, pulse + 3.5, 0, Math.PI * 2); g.stroke();
      }
      // player arrow (heading 0 = +Z = down on map)
      const h = ctx.player?.heading ?? 0;
      g.translate(half, half);
      g.rotate(Math.atan2(Math.sin(h), -Math.cos(h)));
      g.fillStyle = '#38e8ff';
      g.beginPath();
      g.moveTo(0, -8); g.lineTo(5.5, 6); g.lineTo(0, 3); g.lineTo(-5.5, 6);
      g.closePath(); g.fill();
      g.restore();
      // rim + north tick
      g.strokeStyle = 'rgba(56,232,255,0.55)'; g.lineWidth = 2;
      g.beginPath(); g.arc(half, half, half - 2, 0, Math.PI * 2); g.stroke();
      g.fillStyle = '#f4f1e8';
      g.font = 'bold 11px sans-serif'; g.textAlign = 'center';
      g.fillText('N', half, 14);
    }

    ctx.hud = {
      showToast, showCard,
      showWasted: () => showBigCard('WASTED', 'hud-wasted'),
      showBusted: () => showBigCard('BUSTED', 'hud-busted'),
      setPause,
      get pauseOpen() { return pauseOpen; },
    };

    this._update = (dt, c) => {
      const realDt = c.time.realDt || dt;

      if (input.justPressed('pause') && bigCardEl.hidden) setPause(!pauseOpen);

      // timers (real time: HUD runs while paused)
      if (toastTimer > 0 && (toastTimer -= realDt) <= 0) toastEl.hidden = true;
      if (cardTimer > 0 && (cardTimer -= realDt) <= 0) cardEl.hidden = true;
      if (bigCardTimer > 0 && (bigCardTimer -= realDt) <= 0) {
        bigCardEl.hidden = true;
        if (!pauseOpen) input.lockBlocked = false;
      }

      const p = state.player;
      if (p.health !== lastHealth) {
        lastHealth = p.health;
        const pct = Math.max(0, Math.min(100, (p.health / p.maxHealth) * 100));
        healthFill.style.width = `${pct}%`;
        healthFill.className = `hud-health-fill${pct <= 25 ? ' low' : ''}`;
      }
      if (p.money !== lastMoney) {
        lastMoney = p.money;
        moneyEl.textContent = `$${p.money.toLocaleString('en-US')}`;
      }
      if (p.wanted !== lastWanted) { lastWanted = p.wanted; renderStars(p.wanted); }

      const hour = state.time.hour;
      const hh = String(Math.floor(hour) % 24).padStart(2, '0');
      const mm = String(Math.floor((hour % 1) * 60)).padStart(2, '0');
      const clock = `${hh}:${mm}`;
      if (clock !== lastClock) { lastClock = clock; clockEl.textContent = clock; }

      // objective + target marker
      const m = state.mission;
      const objectiveKey = `${m.title}|${m.objective}`;
      if (objectiveKey !== lastObjective) {
        lastObjective = objectiveKey;
        objectiveEl.hidden = !m.objective;
        objectiveTitle.textContent = m.title || '';
        objectiveText.textContent = m.objective || '';
      }
      const target = m.target;
      const playerPos = ctx.player?.position;
      if (target && playerPos) {
        const dx = target.x - playerPos.x, dz = target.z - playerPos.z;
        const dist = Math.hypot(dx, dz);
        tmpV.set(target.x, 2.2, target.z);
        tmpDir.copy(tmpV).sub(ctx.camera.position).normalize();
        ctx.camera.getWorldDirection(tmpCamDir);
        const behind = tmpDir.dot(tmpCamDir) <= 0;
        tmpV.project(ctx.camera);
        let sx = (tmpV.x * 0.5 + 0.5) * window.innerWidth;
        let sy = (-tmpV.y * 0.5 + 0.5) * window.innerHeight;
        if (behind) { sx = window.innerWidth - sx; sy = window.innerHeight - 90; }
        sx = Math.max(40, Math.min(window.innerWidth - 40, sx));
        sy = Math.max(70, Math.min(window.innerHeight - 70, sy));
        markerEl.hidden = false;
        markerEl.style.transform = `translate(${sx}px, ${sy}px) translate(-50%, -100%)`;
        markerDist.textContent = `${Math.round(dist)} m`;
      } else {
        markerEl.hidden = true;
      }

      // speed readout
      const driving = state.mode === 'driving';
      if (driving !== lastDriving) { lastDriving = driving; speedEl.hidden = !driving; }
      if (driving) {
        const v = ctx.vehicles?.getPlayerVehicle?.() || p.vehicle;
        const kmh = Math.round(Math.abs(v?.speed || 0) * 3.6);
        if (kmh !== lastSpeed) { lastSpeed = kmh; speedNum.textContent = String(kmh); }
      }

      mapTimer -= realDt;
      if (mapTimer <= 0) { mapTimer = 1 / 20; drawMinimap(); }
    };

    this._dispose = () => {
      for (const off of unsub) off?.();
      el.remove();
      if (ctx.hud) ctx.hud = null;
    };
  },

  update(dt, ctx) { this._update?.(dt, ctx); },
  dispose() { this._dispose?.(); },
};
