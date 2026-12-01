// Sprite atlas loader and frame table (RENDERER_MIGRATION_PLAN v1.1 §3, PIXEL_STYLE_GUIDE §9).
// Plumbing only: no atlas content ships with this module. A group is
//   atlas_<group>.json + atlas_<group>_<page>.png (+ _n.png normal, _m.png mask; same layout)
// JSON (JSON-Hash):
//   { meta: { group, size:[w,h], pages:[...], ppu:32, provenance:{...} },
//     frames: { "<group>_<id>_<action>_<dir>_<nn>": { page, frame:{x,y,w,h}, sourceSize:{w,h},
//               spriteSourceSize:{x,y,w,h}, anchor:{x,y}, ai:false, aiTool:null } },
//     actions: { "<id>_<action>": { fps, hold:[...], dirs:['s','se','e','ne','n'], frames:n } } }
// Textures: NearestFilter, no mipmaps; albedo sRGB, normal/mask NoColorSpace; flipY off (UVs in the JSON
// are top-left pixel rects, converted here). A missing group or frame is not an error: callers check has()
// and fall back to the procedural mesh (plan §7), and each miss is logged once.
import * as THREE from 'three';
import { TUNE } from '../tuning.js';

const groups = new Map(), warned = new Set();
const base = () => (import.meta.env?.BASE_URL || '/') + 'sprites/';
const warnOnce = msg => { if (!warned.has(msg)) { warned.add(msg); console.warn('[atlas] ' + msg); } };

/** Configure a texture for pixel sprites. kind: 'albedo' | 'normal' | 'mask'. */
export function pixelTex(tex, kind = 'albedo') {
  tex.magFilter = tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.flipY = false;
  tex.colorSpace = kind === 'albedo' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Accept the art team's TexturePacker-style export too (heroes_v2, PIXEL_STYLE_GUIDE v1.9 §4.2):
 * meta.size {w,h} → [w,h]; meta.image/meta.mask → one page; actions "<grp>_<id>_<action>_<dir>" with a
 * frames list + ms[] → also "<id>_<action>" { fps, hold, dirs, frames } as this module expects. Pure. */
export function normalizeAtlasJson(j) {
  if (!j || !j.meta) return j;
  const m = j.meta;
  if (m.canvas && !m.size) m.size = Array.isArray(m.canvas) ? m.canvas : [m.canvas.w, m.canvas.h];
  if (m.size && !Array.isArray(m.size)) m.size = [m.size.w, m.size.h];
  if (m.image && !m.files) m.files = { albedo: m.image, mask: m.mask || null };
  const acts = j.actions || {};
  const hero = m.hero || m.id;
  const facing = m.facing;
  for (const [k, a] of Object.entries({ ...acts })) {
    if (!Array.isArray(a.frames)) continue;
    const p = k.split('_');
    let id, action, dir, key;
    if (p.length >= 4) {
      dir = p.pop(); action = p.pop(); id = p.slice(1).join('_'); key = `${id}_${action}`;
    } else if (hero) {
      action = k;
      id = hero;
      dir = facing;
      key = `${id}_${action}`;
    } else continue;
    const ms = a.ms || [], m0 = Math.min(...ms.filter(Boolean)), base = Number.isFinite(m0) ? m0 : 100;
    const prev = acts[key];
    const dirs = dir ? [...new Set([...(prev?.dirs || []), dir])] : (prev?.dirs || undefined);
    const next = { fps: 1000 / base, hold: ms.map(v => (v || base) / base), frames: a.frames.length, loop: a.loop !== false };
    if (dirs) next.dirs = dirs;
    if (a.clip) next.clip = a.clip;
    if (a.iframes) next.iframes = a.iframes;
    if (a.contact != null) next.contact = a.contact;
    acts[key] = next;
  }
  j.actions = acts;
  return j;
}

/** Validate a frame table; returns a list of problems (empty = ok). Shared with scripts/spritelint.mjs. */
export function checkAtlasJson(j) {
  const errs = [];
  if (!j || !j.meta || !j.frames) return ['missing meta or frames'];
  const [W, H] = j.meta.size || [];
  if (!W || !H) errs.push('meta.size missing');
  for (const [k, f] of Object.entries(j.frames)) {
    if (!f.frame || !f.anchor) errs.push(`${k}: frame/anchor missing`);
    if (typeof f.ai !== 'boolean') errs.push(`${k}: ai flag missing (D13)`);
    if (!('aiTool' in f)) errs.push(`${k}: aiTool missing (D13)`);
    if (f.ai === true && !f.aiTool) errs.push(`${k}: ai:true needs aiTool`);
    if (f.frame && W && (f.frame.x + f.frame.w > W || f.frame.y + f.frame.h > H)) errs.push(`${k}: rect outside page`);
  }
  return errs;
}

/** Build the runtime frame table from parsed JSON (pure; testable without a GPU). */
export function buildFrames(j) {
  const [W, H] = j.meta.size, ppu = j.meta.ppu || 32, frames = new Map();
  for (const [k, f] of Object.entries(j.frames)) {
    const r = f.frame, ss = f.sourceSize || { w: r.w, h: r.h }, off = f.spriteSourceSize || { x: 0, y: 0, w: r.w, h: r.h };
    frames.set(k, {
      key: k, page: f.page || 0,
      uv: new THREE.Vector4(r.x / W, r.y / H, r.w / W, r.h / H), // top-left origin, flipY off
      px: [r.w, r.h],
      size: [r.w / ppu, r.h / ppu], // world units
      // anchor relative to the trimmed rect, in sprite pixels (feet pivot)
      anchor: [f.anchor.x - off.x, f.anchor.y - off.y], source: [ss.w, ss.h],
      ai: f.ai, aiTool: f.aiTool ?? null,
      mouth: f.mouth || null, // jaw point in canvas px (gnaw FX), when the atlas provides it
    });
  }
  return { meta: j.meta, frames, actions: j.actions || {} };
}

/** Load a group. Resolves to the group, or null when its files are missing (mesh fallback). */
export async function loadAtlas(group, { maps = ['albedo', 'mask'], url = base() } = {}) {
  if (groups.has(group)) return groups.get(group);
  let j;
  try {
    const res = await fetch(`${url}atlas_${group}.json`);
    if (!res.ok) throw new Error(res.status);
    j = await res.json();
  } catch { warnOnce(`no atlas for "${group}", using mesh fallback`); return null; }
  normalizeAtlasJson(j);
  const errs = checkAtlasJson(j);
  if (errs.length) { warnOnce(`atlas "${group}" invalid: ${errs.slice(0, 3).join('; ')}`); return null; }
  const at = buildFrames(j), loader = new THREE.TextureLoader(), sfx = { albedo: '', normal: '_n', mask: '_m' };
  const files = j.meta.files;
  at.pages = files ? [await (async () => {
    const page = {};
    for (const m of maps) if (files[m]) page[m] = pixelTex(await loader.loadAsync(url + files[m]), m);
    return page;
  })()] : await Promise.all((j.meta.pages || [0]).map(async p => {
    const page = {};
    for (const m of maps) page[m] = pixelTex(await loader.loadAsync(`${url}atlas_${group}_${p}${sfx[m]}.png`), m);
    return page;
  }));
  at.group = group;
  groups.set(group, at);
  return at;
}

/** Register an already-built atlas (tests, the ?spritelab debug scene, generated textures). */
export function registerAtlas(group, at) { at.group = group; groups.set(group, at); return at; }
export const getAtlas = group => groups.get(group) || null;
/** True when `key` (a frame key, or "<id>_<action>") has sprite data in a loaded group. */
export function has(key, group) {
  const list = group ? [groups.get(group)].filter(Boolean) : groups.values();
  for (const at of list) if (at.frames.has(key) || at.actions[key]) return true;
  return false;
}
/** Release a group's GPU textures (per-level groups are dropped on level change). */
export function releaseAtlas(group) {
  const at = groups.get(group);
  if (!at) return;
  for (const p of at.pages || []) for (const t of Object.values(p)) t.dispose();
  groups.delete(group);
}

// 8-way facing → exported dir + mirror (only s, se, e, ne, n are exported; §9).
const DIRS = [['e', 0], ['ne', 0], ['n', 0], ['ne', 1], ['e', 1], ['se', 1], ['s', 0], ['se', 0]];
/** Facing angle (radians, 0 = +x/east, CCW, screen space) → { dir, flip }. */
export function dirOf(angle) {
  const i = ((Math.round(angle / (Math.PI / 4)) % 8) + 8) % 8;
  return { dir: DIRS[i][0], flip: DIRS[i][1] };
}
/** Frame key per the naming rule: {group}_{id}_{action}_{dir}_{frame:02}. */
export const frameKey = (grp, id, action, dir, n) => `${grp}_${id}_${action}_${dir}_${String(n).padStart(2, '0')}`;


// ---------- optional action clips (gnaw / dodge) ----------
// These are not part of the shipped idle atlas. If a walk_v3 / action_v1 JSON is present under
// /sprites (or a packed sheet was merged into atlas_heroes), the frames are stitched into the
// heroes group. A missing file is silent: the mesh / idle / roll placeholder stays in use.
// Loose-frame atlases (per-frame "file" / "mask", no packed image) are packed into a canvas at load.

/** Paths tried relative to the sprites folder. 404 is not an error. */
export const OPTIONAL_CLIP_ATLASES = [
  'action_v1/sewer_rat/gnaw/s/atlas_tank_gnaw_s.json',
  'action_v1/sewer_rat/dodge/s/atlas_tank_dodge_s.json',
  'action_v1/slinger/gnaw/s/atlas_slinger_gnaw_s.json',
  'action_v1/slinger/dodge/s/atlas_slinger_dodge_s.json',
  'action_v1/sneak/gnaw/s/atlas_sneak_gnaw_s.json',
  'action_v1/sneak/dodge/s/atlas_sneak_dodge_s.json',
  'action_v1/warlock/gnaw/s/atlas_warlock_gnaw_s.json',
  'action_v1/warlock/dodge/s/atlas_warlock_dodge_s.json',
  'atlas_tank_gnaw_s.json',
  'atlas_tank_dodge_s.json',
];

/** Clip names in TUNE.runMode.blockedClips are skipped even when the atlas file is present. */
export const blockedClipNames = () => new Set(TUNE.runMode?.blockedClips || []);

export function clipActionName(key, a) {
  if (typeof key === 'string') {
    const p = key.split('_');
    if (p.length >= 4 && p[0] === 'hero') return p[p.length - 2];
    if (p.length >= 2) return p[p.length - 1];
    if (p.length === 1) return key;
  }
  return a?.clip || key;
}

/** Drop blocked actions and their frames from an atlas JSON (mutates and returns `j`). */
export function stripBlockedClips(j, blocked) {
  const block = blocked instanceof Set ? blocked : new Set(blocked || TUNE.runMode?.blockedClips || []);
  if (!block.size || !j?.actions) return j;
  const dropAct = [];
  const dropFr = new Set();
  for (const [k, a] of Object.entries(j.actions)) {
    const name = clipActionName(k, a);
    if (!(block.has(k) || block.has(name) || [...block].some(b => k === b || k.endsWith('_' + b)))) continue;
    dropAct.push(k);
    if (Array.isArray(a?.frames)) for (const fr of a.frames) if (typeof fr === 'string') dropFr.add(fr);
  }
  for (const k of Object.keys(j.frames || {})) {
    if ([...block].some(b => k.includes(`_${b}_`))) dropFr.add(k);
  }
  for (const k of dropAct) delete j.actions[k];
  for (const k of dropFr) delete j.frames[k];
  return j;
}

function stripBuiltAtlas(at, blocked) {
  const block = blocked instanceof Set ? blocked : new Set(blocked || TUNE.runMode?.blockedClips || []);
  if (!block.size || !at) return at;
  for (const k of Object.keys(at.actions || {})) {
    if (block.has(k) || [...block].some(b => k === b || k.endsWith('_' + b))) delete at.actions[k];
  }
  if (at.frames && typeof at.frames.keys === 'function') {
    for (const k of [...at.frames.keys()]) {
      if ([...block].some(b => k.includes(`_${b}_`))) at.frames.delete(k);
    }
  }
  return at;
}

/** When an action_v1 atlas has no packed sheet, point each frame at frames/<key>.png (+ _m mask). */
export function inferLooseClipFiles(j) {
  if (!j?.frames) return j;
  if (j.meta?.image || j.meta?.files?.albedo || (j.meta?.pages && j.meta.pages.length)) return j;
  for (const [k, f] of Object.entries(j.frames)) {
    if (!f) continue;
    if (!f.file) f.file = `frames/${k}.png`;
    if (!f.mask) f.mask = `frames/${k}_m.png`;
  }
  return j;
}

const isLoose = j => j && j.frames && Object.values(j.frames).some(f => f && f.file) && !j.meta?.image && !j.meta?.files?.albedo && !(j.meta?.pages && j.meta.pages.length);

function jsonDir(url) { return url.replace(/[^/]+$/, ''); }

function loadImg(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(url));
    img.src = url;
  });
}

function canvasTex(canvas, kind) {
  const tex = new THREE.CanvasTexture(canvas);
  return pixelTex(tex, kind);
}

/** Pack a loose-frame action atlas (one PNG per frame) into a single page. Mutates `j.frames` rects. */
export async function packLooseAtlas(j, jsonUrl) {
  const names = Object.keys(j.frames);
  const first = j.frames[names[0]] || {};
  const fw = (first.sourceSize && first.sourceSize.w) || first.frame?.w || 128;
  const fh = (first.sourceSize && first.sourceSize.h) || first.frame?.h || 160;
  const cols = Math.max(1, Math.ceil(Math.sqrt(names.length)));
  const rows = Math.max(1, Math.ceil(names.length / cols));
  const W = cols * fw, H = rows * fh;
  const albedo = document.createElement('canvas'); albedo.width = W; albedo.height = H;
  const mask = document.createElement('canvas'); mask.width = W; mask.height = H;
  const actx = albedo.getContext('2d'), mctx = mask.getContext('2d');
  const dir = jsonDir(jsonUrl);
  let i = 0, gotMask = false;
  for (const k of names) {
    const f = j.frames[k];
    const x = (i % cols) * fw, y = ((i / cols) | 0) * fh;
    if (f.file) {
      try { actx.drawImage(await loadImg(dir + f.file), x, y); }
      catch { warnOnce(`clip frame missing: ${f.file}`); }
    }
    if (f.mask) {
      try { mctx.drawImage(await loadImg(dir + f.mask), x, y); gotMask = true; }
      catch { /* mask is optional */ }
    }
    f.frame = { x, y, w: fw, h: fh };
    f.spriteSourceSize = f.spriteSourceSize || { x: 0, y: 0, w: fw, h: fh };
    i++;
  }
  j.meta = j.meta || {};
  j.meta.size = { w: W, h: H };
  return { json: j, albedo, mask: gotMask ? mask : null };
}

async function fetchJson(url) {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    return await res.json();
  } catch { return null; }
}

/**
 * Fetch one optional clip atlas (packed or loose). Returns { frames, actions, pages, meta } or null.
 * Does not register the group — call mergeClipAtlas() to stitch into heroes.
 */
export async function loadClipAtlas(url) {
  const j = await fetchJson(url);
  if (!j || !j.frames) return null;
  inferLooseClipFiles(j);
  stripBlockedClips(j);
  let albedo = null, mask = null;
  if (isLoose(j)) {
    const packed = await packLooseAtlas(j, url);
    albedo = packed.albedo; mask = packed.mask;
  } else {
    normalizeAtlasJson(j);
    const dir = jsonDir(url);
    const files = j.meta?.files || (j.meta?.image ? { albedo: j.meta.image, mask: j.meta.mask } : null);
    if (files?.albedo) {
      try { albedo = await loadImg(dir + files.albedo); } catch { warnOnce(`clip image missing: ${files.albedo}`); return null; }
      if (files.mask) try { mask = await loadImg(dir + files.mask); } catch { /* optional */ }
    }
  }
  if (!albedo) return null;
  normalizeAtlasJson(j);
  const errs = checkAtlasJson(j);
  if (errs.length) { warnOnce(`clip atlas ${url} invalid: ${errs.slice(0, 3).join('; ')}`); return null; }
  const at = buildFrames(j);
  stripBuiltAtlas(at);
  const asTex = (img, kind) => {
    if (!img) return null;
    if (img instanceof THREE.Texture) return img;
    return canvasTex(img instanceof HTMLCanvasElement ? img : drawToCanvas(img), kind);
  };
  at.pages = [{ albedo: asTex(albedo, 'albedo'), mask: asTex(mask, 'mask') }];
  return at;
}

function drawToCanvas(img) {
  const c = document.createElement('canvas');
  c.width = img.naturalWidth || img.width; c.height = img.naturalHeight || img.height;
  c.getContext('2d').drawImage(img, 0, 0);
  return c;
}

function imageOf(tex) {
  const img = tex && tex.image;
  if (!img) return null;
  if (img instanceof HTMLCanvasElement) return img;
  return drawToCanvas(img);
}

/** Stitch a loaded clip atlas into an existing group (typically "heroes") as extra rows on page 0. */
export function mergeClipAtlas(group, clip) {
  const at = groups.get(group);
  if (!at || !clip) return at;
  const srcPage = at.pages?.[0], clipPage = clip.pages?.[0];
  if (!srcPage?.albedo || !clipPage?.albedo) {
    // No GPU pages (unit tests): just merge the tables.
    for (const [k, f] of clip.frames) at.frames.set(k, f);
    Object.assign(at.actions, clip.actions);
    return at;
  }
  const src = imageOf(srcPage.albedo), extra = imageOf(clipPage.albedo);
  if (!src || !extra) return at;
  const W = Math.max(src.width, extra.width), H = src.height + extra.height;
  const albedo = document.createElement('canvas'); albedo.width = W; albedo.height = H;
  albedo.getContext('2d').drawImage(src, 0, 0);
  albedo.getContext('2d').drawImage(extra, 0, src.height);
  let maskC = null;
  const srcM = srcPage.mask && imageOf(srcPage.mask), extraM = clipPage.mask && imageOf(clipPage.mask);
  if (srcM || extraM) {
    maskC = document.createElement('canvas'); maskC.width = W; maskC.height = H;
    if (srcM) maskC.getContext('2d').drawImage(srcM, 0, 0);
    if (extraM) maskC.getContext('2d').drawImage(extraM, 0, src.height);
  }
  // Rebuild UVs against the new page size. Existing frames sit at the top; clip frames shift down.
  const oldW = at.meta.size?.[0] || src.width, oldH = at.meta.size?.[1] || src.height;
  at.meta.size = [W, H];
  for (const f of at.frames.values()) {
    const x = f.uv.x * oldW, y = f.uv.y * oldH, w = f.uv.z * oldW, h = f.uv.w * oldH;
    f.uv.set(x / W, y / H, w / W, h / H);
  }
  for (const [k, f] of clip.frames) {
    const nf = { ...f, uv: f.uv.clone() };
    const x = f.uv.x * extra.width, y = f.uv.y * extra.height + src.height, w = f.uv.z * extra.width, h = f.uv.w * extra.height;
    nf.uv.set(x / W, y / H, w / W, h / H);
    at.frames.set(k, nf);
  }
  Object.assign(at.actions, clip.actions);
  const alb = canvasTex(albedo, 'albedo');
  const msk = maskC ? canvasTex(maskC, 'mask') : srcPage.mask || null;
  at.pages[0] = { albedo: alb, mask: msk };
  return at;
}

/** Load every optional clip atlas that is present and stitch it into `group`. Missing files are ignored. */
export async function loadOptionalClips(group = 'heroes', urls = OPTIONAL_CLIP_ATLASES) {
  const root = base();
  let n = 0;
  for (const rel of urls) {
    const clip = await loadClipAtlas(root + rel);
    if (!clip) continue;
    mergeClipAtlas(group, clip);
    n++;
  }
  return n;
}
