// Tiny synchronous event bus — owned by Agent A.
// Usage: events.on('wanted:changed', fn) -> unsubscribe fn; events.once(type, fn);
//        events.off(type, fn); events.emit(type, payload).

export class EventBus {
  constructor() {
    this._map = new Map();
  }

  on(type, fn) {
    if (typeof fn !== 'function') return () => {};
    let set = this._map.get(type);
    if (!set) { set = new Set(); this._map.set(type, set); }
    set.add(fn);
    return () => this.off(type, fn);
  }

  once(type, fn) {
    const wrap = (payload) => { this.off(type, wrap); fn(payload); };
    return this.on(type, wrap);
  }

  off(type, fn) {
    const set = this._map.get(type);
    if (set) { set.delete(fn); if (set.size === 0) this._map.delete(type); }
  }

  emit(type, payload) {
    const set = this._map.get(type);
    if (!set || set.size === 0) return;
    // copy so handlers can unsubscribe while we iterate
    for (const fn of Array.from(set)) {
      try { fn(payload); }
      catch (err) { console.error(`[events] handler for "${type}" threw:`, err); }
    }
  }

  clear() { this._map.clear(); }
}
