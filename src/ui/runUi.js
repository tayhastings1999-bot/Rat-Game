// HTML for the run-mode screens (mutation pick, doors, run summary) and the run HUD strip.
// Colours come from PAL only; strain / rarity colours are listed in data/mutations.js.
import { PAL, css } from '../render/palette.js';
import { STRAINS, RARITY, SYNERGY, nextSynergy } from '../data/mutations.js';
import { REWARDS, ELITE_MODS } from '../game/runRooms.js';

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const chip = (txt, col) => `<span class="rchip" style="--c:${css(col)}">${esc(txt)}</span>`;
const fmtT = t => { t = Math.max(0, t | 0); return `${String((t / 60) | 0).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`; };

/** 1-of-3 pick. choices: mutation objects; picks: ids already taken. */
export function pickHtml({ choices, picks, rerolls, title, kick }) {
  return `<div class="panel frame mutate-panel"><div class="kick px">${esc(kick || 'Room cleared · pick 1 of 3')}</div>
    <h2>${esc(title || 'Mutate')}</h2>
    <p>Choose a mutation. It lasts the rest of this run. Two or three of one strain switch on a synergy.</p>
    <div class="cards mutate-cards">${choices.map((m, i) => {
      const S = STRAINS[m.strain], R = RARITY[m.rarity], nx = nextSynergy(m.strain, picks);
      return `<button class="card rcard" data-mut="${m.id}" data-i="${i}" data-rarity="${m.rarity}" style="--rc:${css(R.col)};--sc:${css(S.col)}">
      <div class="row"><span class="key px">${i + 1}</span><span class="role">${chip(S.name, S.col)} ${chip(R.name, R.col)} <i class="px">${esc(m.slot)}</i></span></div>
      <b>${esc(m.name)}</b><span class="d">${esc(m.desc)}</span>
      ${m.base ? `<span class="syn px">Evolves ${esc(m.base.replace(/([A-Z])/g, ' $1').replace(/^./, c => c.toUpperCase()))}</span>` : nx ? `<span class="syn px">${esc(S.name)} ${nx.at - 1}→${nx.at}: ${esc(nx.name)}</span>` : ''}</button>`;
    }).join('')}</div>
    <div class="btns"><button class="btn ghost" id="rerollBtn" ${rerolls > 0 ? '' : 'disabled'}>Reroll (${rerolls})</button>
    <span class="px" style="font-size:12px">Press 1–3 · R to reroll</span></div></div>`;
}

/** Choose the next door. doors: [{ reward, elite? }]; next: the next room's name. */
export function doorsHtml({ doors, next, room, total, boss }) {
  if (boss) {
    return `<div class="panel frame door-panel"><div class="kick px">Room ${room}/${total} cleared</div><h2>The Court</h2>
      <p>The last door. Something big is breathing behind it.</p>
      <div class="cards door-cards"><button class="card rdoor boss" data-door="0"><div class="row"><span class="key px">1</span><span class="role">Boss</span></div>
      <b>${esc(next)}</b><span class="d">Beat it to escape.</span></button></div><p class="px" style="font-size:12px">Press 1</p></div>`;
  }
  return `<div class="panel frame door-panel"><div class="kick px">Room ${room}/${total} cleared · choose a door</div><h2>Two doors</h2>
    <p>Next: ${esc(next)}. The reward is paid when you clear it.</p>
    <div class="cards door-cards">${doors.map((d, i) => { const R = REWARDS[d.reward]; return `<button class="card rdoor${d.reward === 'elite' ? ' elite' : ''}" data-door="${i}" data-reward="${d.reward}">
      <div class="row"><span class="key px">${i + 1}</span><span class="role">${d.reward === 'elite' ? 'Risk' : 'Reward'}</span></div>
      <span class="ricon px">${R.icon}</span><b>${esc(R.name)}</b><span class="d">${esc(R.desc)}</span></button>`; }).join('')}</div>
    <p class="px" style="font-size:12px">Press 1–2</p></div>`;
}

/** Death / win summary with the between-runs shop. */
export function summaryHtml({ won, stats, picks, syn, meta, shop, pay, rooms }) {
  const muts = picks.map(m => chip(m.name, STRAINS[m.strain].col)).join(' ') || '<i>none</i>';
  const syns = Object.entries(SYNERGY).flatMap(([k, list]) => list.filter(s => syn.on[s.id]).map(s => chip(s.name, STRAINS[k].col))).join(' ');
  const nextBuy = shop.find(s => s.cost > meta.cheese);
  return `<div class="panel frame run-summary"><div class="kick px">Bite, Mutate, Escape</div>
    <h1 style="font-size:clamp(48px,8vw,96px)">${won ? 'You escaped' : 'You died'}</h1>
    <div class="rstats">
      <div><b>${fmtT(stats.time)}</b><span>time</span></div>
      <div><b>${won ? 'Boss' : `${Math.min(stats.room + 1, rooms + 1)}/${rooms + 1}`}</b><span>${won ? 'beaten' : 'room reached'}</span></div>
      <div><b>${stats.kills}</b><span>kills</span></div>
      <div><b>${stats.elites}</b><span>elites</span></div>
      <div><b>x${stats.bestCombo}</b><span>best combo</span></div>
      <div><b>+${pay}</b><span>cheese</span></div>
    </div>
    <p>Mutations: ${muts}${syns ? `<br>Synergies: ${syns}` : ''}</p>
    <div class="rshop"><div class="kick px">Cheese ${meta.cheese} · spend it, then go again</div>
      <div class="cards">${shop.slice(0, 6).map(s => `<button class="card rbuy" data-buy="${s.kind}:${s.id}" ${meta.cheese >= s.cost ? '' : 'disabled'}>
        <div class="row"><span class="role">${s.kind === 'mut' ? 'Unlock mutation' : 'Starting perk'}</span><span class="key px">${s.cost}</span></div>
        <b>${esc(s.name)}</b><span class="d">${esc(s.desc)}</span></button>`).join('') || '<p>Everything unlocked.</p>'}</div>
      ${nextBuy ? `<p class="px" style="font-size:12px">Next unlock: ${esc(nextBuy.name)} in ${nextBuy.cost - meta.cheese} cheese</p>` : ''}
    </div>
    <div class="btns"><button class="btn" id="sliceAgain">Run again</button>
    <span class="px" style="font-size:12px;color:var(--dim)">R or Enter · straight back in</span></div></div>`;
}

/** The run strip at the top of the screen. */
export function hudHtml({ room, total, name, wave, waves, combo, comboMul, tier, cheese, picks, boss }) {
  const muts = picks.map(m => `<i style="--c:${css(STRAINS[m.strain].col)}" title="${esc(m.name)}">${esc(m.name.split(' ').map(w => w[0]).join(''))}</i>`).join('');
  return `<div class="rh-room px">${boss ? 'BOSS' : `ROOM ${room + 1}/${total}`} · ${esc(name)}${!boss && waves ? ` · WAVE ${wave + 1}/${waves}` : ''}</div>
    <div class="rh-muts">${muts}</div>
    <div class="rh-cheese px">CHEESE ${cheese}</div>
    ${combo >= 3 ? `<div class="rh-combo${tier ? ' t' + tier : ''}"><b>x${combo}</b><span class="px">${tier ? esc(['', 'Savage', 'Rabid', 'Plague'][tier]) + ' · ' : ''}DMG x${comboMul.toFixed(2)}</span></div>` : ''}`;
}

export const eliteLabel = (mod, type) => `${(ELITE_MODS[mod] || { name: 'Elite' }).name} ${type}`.toUpperCase();
export const BONE = css(PAL.bone);
