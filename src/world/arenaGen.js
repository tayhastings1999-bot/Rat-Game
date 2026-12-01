// Short placeholder arenas for the Bite, Mutate, Escape slice, built from
// existing tile ids (walls, floor, grass, road, a water gutter, metal pillars).
import { M, allocMap, gi, TL, WH } from './grid.js';

const SIZE = 20;
const ROOM = { x: 4, y: 4, w: 12, h: 12, cx: 10, cy: 10 };

function paint(kind, trim) {
  allocMap(SIZE, kind);
  M.hgt.fill(WH);
  const { x, y, w, h } = ROOM;
  for (let gz = y; gz < y + h; gz++) for (let gx = x; gx < x + w; gx++) {
    M.grid[gi(gx, gz)] = TL.FLOOR;
    M.hgt[gi(gx, gz)] = 0;
  }
  if (trim === 'grass') {
    for (let gz = y + 2; gz < y + h - 2; gz++) for (let gx = x + 2; gx < x + w - 2; gx++) {
      if ((gx + gz) % 3 === 0) M.grid[gi(gx, gz)] = TL.GRASS;
    }
  }
  if (trim === 'pillars') {
    // One-tile metal pillars inset from each corner — existing solid tile, path still open.
    for (const [gx, gz] of [[x + 2, y + 2], [x + w - 3, y + 2], [x + 2, y + h - 3], [x + w - 3, y + h - 3]]) {
      M.grid[gi(gx, gz)] = TL.METAL;
      M.hgt[gi(gx, gz)] = 1.6;
    }
  }
  if (trim === 'channel') {
    // A one-tile water gutter along the south interior, using the sewer water tile.
    for (let gx = x + 2; gx < x + w - 2; gx++) M.grid[gi(gx, y + h - 2)] = TL.WATER;
  }
  const room = { ...ROOM };
  return {
    rooms: [room],
    startRoom: room,
    pockets: [],
    byDist: [room],
    metal: [],
    ducts: [],
    lampSpots: [],
    neonSpots: [],
    carSpots: [],
    dumpSpots: [],
  };
}

// 4 wave rooms + a boss room. Each uses a different mix of existing tiles.
const TRIMS = ['plain', 'grass', 'pillars', 'channel', 'plain'];

/** Build arena `index` (0–3 = wave rooms, 4 = boss). */
export function genArena(index = 0) {
  const i = Math.max(0, Math.min(TRIMS.length - 1, index | 0));
  return paint('sewer', TRIMS[i]);
}

export const arenaRoom = () => ({ ...ROOM });
