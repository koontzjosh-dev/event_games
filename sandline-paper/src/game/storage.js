// Local persistence for best scores, ghosts and settings. Everything goes
// through this module, so swapping in a server (leaderboards, shared ghosts)
// later only means changing these functions.

const PREFIX = 'sandline.v3.'; // bump with GHOST_VERSION: courses/physics changed

function read(key, fallback = null) {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw == null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function write(key, value) {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export const Store = {
  getBest: (modeKey) => read(`best.${modeKey}`),
  setBest: (modeKey, record) => write(`best.${modeKey}`, record),
  getGhost: (levelId) => read(`ghost.${levelId}`),
  setGhost: (levelId, data) => write(`ghost.${levelId}`, data),
  getSetting: (name, fallback) => read(`setting.${name}`, fallback),
  setSetting: (name, value) => write(`setting.${name}`, value),
};
