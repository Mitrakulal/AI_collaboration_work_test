// SOLMARIS: NEON TIDE — entry point (owned by Agent A).
// Boots the core game; all gameplay systems are auto-loaded from src/systems/<name>/index.js.
import './style.css';
import { createGame } from './core/game.js';

const game = createGame({ container: document.getElementById('app') });

// Debug handle (handy in the browser console: __SOLMARIS__.ctx).
window.__SOLMARIS__ = game;

game.start();
