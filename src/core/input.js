// Keyboard + mouse input — owned by Agent A.
// Systems query ACTIONS (not raw key codes): input.isDown('forward'), input.justPressed('use').
// Core calls input.endFrame() after every update tick, which clears "just pressed" edges and
// mouse deltas (input.mouse.dx/dy).

export const ACTIONS = {
  forward: ['KeyW', 'ArrowUp'],
  back: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  run: ['ShiftLeft', 'ShiftRight'],
  jump: ['Space'],
  handbrake: ['Space'],
  use: ['KeyF', 'KeyE'],          // enter / exit vehicle
  horn: ['KeyH'],
  camera: ['KeyC'],               // toggle camera look mode
  pause: ['Escape', 'KeyP'],
  resetVehicle: ['KeyR']
};

function isTypingTarget(t) {
  if (!t) return false;
  const tag = (t.tagName || '').toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || t.isContentEditable === true;
}

export class Input {
  constructor({ events, target }) {
    this.events = events;
    this.target = target;              // canvas — click it to lock the pointer for mouse-look
    this.down = new Set();             // currently held key codes
    this.pressedNow = new Set();       // codes pressed since the last endFrame()
    this.releasedNow = new Set();
    this.mouse = { x: 0, y: 0, dx: 0, dy: 0, locked: false, left: false, right: false };
    this.lockBlocked = false;          // HUD sets this true while a menu is open (so clicks on the canvas don't re-lock)
    this.enabled = true;

    this._onKeyDown = (e) => {
      if (!this.enabled || isTypingTarget(e.target)) return;
      if (e.repeat) return;
      if (this._isGameKey(e.code)) e.preventDefault();
      this.down.add(e.code);
      this.pressedNow.add(e.code);
      this.events.emit('input:keydown', { code: e.code, key: e.key });
    };
    this._onKeyUp = (e) => {
      if (isTypingTarget(e.target)) return;
      if (this._isGameKey(e.code)) e.preventDefault();
      this.down.delete(e.code);
      this.releasedNow.add(e.code);
      this.events.emit('input:keyup', { code: e.code, key: e.key });
    };
    this._onBlur = () => { this.down.clear(); this.mouse.left = false; this.mouse.right = false; };
    this._onMouseMove = (e) => {
      this.mouse.x = e.clientX; this.mouse.y = e.clientY;
      if (document.pointerLockElement === this.target) {
        this.mouse.dx += e.movementX || 0;
        this.mouse.dy += e.movementY || 0;
      }
    };
    this._onMouseDown = (e) => {
      if (isTypingTarget(e.target)) return;
      if (e.button === 0) this.mouse.left = true;
      if (e.button === 2) this.mouse.right = true;
    };
    this._onMouseUp = (e) => {
      if (e.button === 0) this.mouse.left = false;
      if (e.button === 2) this.mouse.right = false;
    };
    this._onLockChange = () => {
      this.mouse.locked = document.pointerLockElement === this.target;
      this.events.emit('input:pointerlock', { locked: this.mouse.locked });
    };
    this._onClick = () => { this.requestPointerLock(); };
    this._onContextMenu = (e) => e.preventDefault();

    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('blur', this._onBlur);
    window.addEventListener('mousemove', this._onMouseMove);
    window.addEventListener('mousedown', this._onMouseDown);
    window.addEventListener('mouseup', this._onMouseUp);
    document.addEventListener('pointerlockchange', this._onLockChange);
    if (target) {
      target.addEventListener('click', this._onClick);
      target.addEventListener('contextmenu', this._onContextMenu);
    }
  }

  _isGameKey(code) {
    for (const codes of Object.values(ACTIONS)) if (codes.includes(code)) return true;
    return false;
  }

  /** True while any key bound to `action` is held. */
  isDown(action) {
    const codes = ACTIONS[action];
    if (!codes) return false;
    for (let i = 0; i < codes.length; i++) if (this.down.has(codes[i])) return true;
    return false;
  }

  /** True only on the frame a key bound to `action` went down. */
  justPressed(action) {
    const codes = ACTIONS[action];
    if (!codes) return false;
    for (let i = 0; i < codes.length; i++) if (this.pressedNow.has(codes[i])) return true;
    return false;
  }

  justReleased(action) {
    const codes = ACTIONS[action];
    if (!codes) return false;
    for (let i = 0; i < codes.length; i++) if (this.releasedNow.has(codes[i])) return true;
    return false;
  }

  isKeyDown(code) { return this.down.has(code); }
  justKeyPressed(code) { return this.pressedNow.has(code); }

  requestPointerLock() {
    if (!this.target || this.lockBlocked) return;
    if (document.pointerLockElement === this.target) return;
    try {
      const p = this.target.requestPointerLock();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch (_) { /* ignore (e.g. headless / unsupported) */ }
  }

  exitPointerLock() {
    if (document.pointerLockElement === this.target) {
      try { document.exitPointerLock(); } catch (_) { /* ignore */ }
    }
  }

  /** Called by core once per rendered frame, after all systems updated. */
  endFrame() {
    this.pressedNow.clear();
    this.releasedNow.clear();
    this.mouse.dx = 0;
    this.mouse.dy = 0;
  }

  dispose() {
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('blur', this._onBlur);
    window.removeEventListener('mousemove', this._onMouseMove);
    window.removeEventListener('mousedown', this._onMouseDown);
    window.removeEventListener('mouseup', this._onMouseUp);
    document.removeEventListener('pointerlockchange', this._onLockChange);
    if (this.target) {
      this.target.removeEventListener('click', this._onClick);
      this.target.removeEventListener('contextmenu', this._onContextMenu);
    }
    this.down.clear();
    this.pressedNow.clear();
    this.releasedNow.clear();
  }
}
