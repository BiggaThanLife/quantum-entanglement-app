// Built-in sets with step-by-step instructions, plus helpers shared with imported sets.
// A placement is { p: part id, c: colour id, x, z (studs), y (plates), r (quarter turns) }.
// A set's inventory is worked out from its steps; imported sets have an inventory and no steps.

const P = (p, c, x, y, z, r = 0) => ({ p, c, x, y, z, r });
const RED = 4, BLUE = 1, YELLOW = 14, GREEN = 2, WHITE = 15, GRAY = 71, DGRAY = 72,
  ORANGE = 25, TAN = 19, BROWN = 70, AZURE = 322, PINK = 29, LIME = 27, BLACK = 0;

export const BUILT_IN_SETS = [
  {
    id: 'tiny-tower', name: 'Tiny Tower', blurb: 'A 7-piece warm-up.',
    steps: [
      [P('3020', DGRAY, 0, 0, 0)],
      [P('3001', RED, 0, 1, 0)],
      [P('3003', YELLOW, 0, 4, 0), P('3003', BLUE, 0, 4, 2)],
      [P('3004', GREEN, 0, 7, 0), P('3004', GREEN, 1, 7, 2)],
      [P('3039', ORANGE, 0, 10, 0)],
    ],
  },
  {
    id: 'cottage', name: 'Garden Cottage', blurb: 'A little house with a tree and a path.',
    steps: [
      [P('3036', GREEN, 0, 0, 0)],
      [P('3069b', TAN, 2, 1, 0, 1), P('3024', PINK, 0, 1, 1), P('3024', YELLOW, 5, 1, 2), P('3024', PINK, 5, 1, 4)],
      // walls, first course: door gap at the front (x 2..3)
      [P('3005', WHITE, 1, 1, 1), P('3005', WHITE, 4, 1, 1), P('3010', WHITE, 1, 1, 6, 1),
        P('3010', WHITE, 1, 1, 2), P('3010', WHITE, 4, 1, 2)],
      // second course with windows on the sides
      [P('3005', WHITE, 1, 4, 1), P('3005', WHITE, 4, 4, 1), P('3010', WHITE, 1, 4, 6, 1),
        P('3005', WHITE, 1, 4, 2), P('3004', AZURE, 1, 4, 3), P('3005', WHITE, 1, 4, 5),
        P('3005', WHITE, 4, 4, 2), P('3004', AZURE, 4, 4, 3), P('3005', WHITE, 4, 4, 5)],
      // lintel course closes over the door
      [P('3010', RED, 1, 7, 1, 1), P('3010', WHITE, 1, 7, 6, 1), P('3010', WHITE, 1, 7, 2), P('3010', WHITE, 4, 7, 2)],
      [P('3032', DGRAY, 1, 10, 1)],
      // roof: slopes face out front and back, a 2x4 ridge in the middle
      [P('3039', RED, 1, 11, 1, 2), P('3039', RED, 3, 11, 1, 2), P('3001', RED, 1, 11, 3, 1),
        P('3039', RED, 1, 11, 5), P('3039', RED, 3, 11, 5)],
      [P('3005', BROWN, 0, 1, 7), P('3005', BROWN, 0, 4, 7), P('3004', LIME, 0, 7, 7, 1), P('3023', GREEN, 0, 10, 7, 1),
        P('3005', DGRAY, 4, 14, 3), P('3024', BLACK, 4, 17, 3)],
    ],
  },
];

export function inventoryOf(set) {
  if (set.inventory) return set.inventory;
  const m = new Map();
  for (const step of set.steps) for (const b of step) {
    const k = b.p + '/' + b.c;
    m.set(k, (m.get(k) || 0) + 1);
  }
  return [...m].map(([k, qty]) => { const [p, c] = k.split('/'); return { p, c: Number(c), qty }; });
}

export const pieceCount = (set) => inventoryOf(set).reduce((n, i) => n + i.qty, 0);

// ---------- storage ----------
const LS_SETS = 'bb.sets.v1', LS_PROG = 'bb.progress.v1.';
// Storage can be missing or refuse (private mode, sandboxed frames): never let that break play.
export const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} },
};

export function loadImportedSets() {
  try { return JSON.parse(store.get(LS_SETS)) || []; } catch { return []; }
}
export function saveImportedSet(set) {
  const all = loadImportedSets().filter(s => s.id !== set.id);
  all.push(set);
  store.set(LS_SETS, JSON.stringify(all));
}
export function deleteImportedSet(id) {
  store.set(LS_SETS, JSON.stringify(loadImportedSets().filter(s => s.id !== id)));
  store.del(LS_PROG + id);
}
export function allSets() { return [...BUILT_IN_SETS, ...loadImportedSets()]; }
export function getProgress(id) {
  try { return JSON.parse(store.get(LS_PROG + id)) || null; } catch { return null; }
}
export function saveProgress(id, prog) { store.set(LS_PROG + id, JSON.stringify(prog)); }
export function resetProgress(id) { store.del(LS_PROG + id); }
