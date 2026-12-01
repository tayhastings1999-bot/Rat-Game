// Keyboard and mouse. The mouse aims on the ground; left click or J attacks
// (hold to repeat). The camera is a fixed-angle follow; the wheel zooms.
import { advance as storyAdvance, skip as storySkip, choose as storyChoose } from './story.js';
import { clamp } from '../core/util.js';
import { G, P } from '../core/state.js';
import { canvas } from '../render/renderer.js';
import { audioInit } from '../audio/audio.js';
import { pickerClasses, classOpen } from '../data/classes.js';
import { keys, startRoll, toggleLock, useSpecial, pressE } from '../entities/player.js';
import { startRun, menu } from './flow.js';
import { toggleScent } from './scent.js';
import { pause, resume, openMap, pickSlot } from '../ui/screens.js';
import { useFlask, cycleFlask } from './shop.js';
import { coop, P2_CODES, dropIn, dropOut, slotOf } from './coop.js';
import { renderSlots } from '../ui/hud.js';
import { useSig } from './signature.js';
import { TUNE } from '../tuning.js';
import { turboDown, turboUp } from './turbo.js';
import { throwVial } from './vials.js';
import { tallyContinue } from '../ui/tally.js';
import { stepFrom } from '../render/camstep.js';
import { isRunMode, handleSliceKey, setGnawHeld, cancelGnaw, bufferInput, noteInput, clearAllBuffers } from './runMode.js';

/** Attack is held while the mouse button, J or the touch button is down. */
const held = { mouse: false, key: false };
export const setTouchAttack = on => { G.touchAttack = on; syncAttack(); };
function syncAttack() { G.attack = held.mouse || held.key || !!G.touchAttack; }

/** Drop a held or buffered attack so a J pressed on pause or a mutation pick cannot fire after resume. */
export function clearAttackInput() {
  held.mouse = held.key = false;
  G.touchAttack = false;
  syncAttack();
  if (isRunMode()) clearAllBuffers();
}

function playAttackOk() { return G.state === 'play'; }

export function initInput() {
  addEventListener('keydown', e => {
    audioInit();
    if (e.target && (e.target.tagName === 'TEXTAREA' || e.target.tagName === 'INPUT') && e.code !== 'Escape') return;
    keys[e.code] = true;
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.code)) e.preventDefault();
    if (e.code === 'KeyJ') {
      if (!playAttackOk()) return;
      held.key = true; syncAttack();
      if (isRunMode() && P.gnaw) cancelGnaw('attack');
      if (isRunMode()) { noteInput('attack'); bufferInput('attack'); }
    }
    // F6: the second keyboard player (arrows + numpad) drops in, or out again, mid-run.
    if (e.code === 'F6' && G.state === 'play' && !e.repeat) { const k = slotOf('kb2'); if (k > 0) dropOut(k); else dropIn('kb2'); }
    if (e.code === 'KeyX' && G.state === 'play' && !isRunMode()) turboDown();
    if (e.repeat) return;
    if (isRunMode() && handleSliceKey(e.code)) return;
    const s = G.state;
    if (s === 'play') {
      if (isRunMode() && ['KeyW', 'KeyA', 'KeyS', 'KeyD'].includes(e.code)) noteInput('move');
      if (e.code === 'Escape' || e.code === 'KeyP') { pause(true); return; }
      if (P.downed || (coop.on && P2_CODES.has(e.code))) return; // co-op: downed, or another player's key
      if (e.code === 'Space') P.buffer = 0.13;
      if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') startRoll();
      if (e.code === 'KeyR') toggleLock();
      if (e.code === 'KeyQ') useSpecial();
      if (e.code === 'KeyG') useSig();
      if (e.code === 'KeyZ') throwVial();
      if (e.code === 'KeyV') { useFlask(); renderSlots(); }
      if (e.code === 'KeyB') { cycleFlask(); renderSlots(); }
      if (e.code === 'KeyE') pressE();
      if (e.code === 'KeyF') toggleScent();
      if (e.code === 'KeyM' || e.code === 'Tab') openMap();
    } else if (s === 'paused' || s === 'map') {
      if (['Escape', 'KeyP', 'KeyM', 'Tab', 'Enter'].includes(e.code)) resume();
    } else if (s === 'menu') {
      const i = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7'].indexOf(e.code);
      const k = pickerClasses()[i];
      if (i >= 0 && k && classOpen(k)) startRun(k);
    } else if (s === 'slots') {
      const i = ['Digit1', 'Digit2', 'Digit3'].indexOf(e.code);
      if (i >= 0) pickSlot(i + 1);
    } else if (s === 'tally') {
      if (['Space', 'Enter', 'KeyE'].includes(e.code)) tallyContinue();
    } else if (s === 'dead') {
      if (e.code === 'KeyR' || e.code === 'Enter') menu();
    } else if (s === 'story') {
      if (['Space', 'Enter', 'KeyE'].includes(e.code)) storyAdvance();
      if (e.code === 'Escape') storySkip();
      const i = ['Digit1', 'Digit2', 'Digit3'].indexOf(e.code);
      if (i >= 0) storyChoose(i);
    }
  });
  addEventListener('keyup', e => {
    keys[e.code] = false;
    if (e.code === 'KeyJ') { held.key = false; syncAttack(); }
    if (e.code === 'KeyX' && !isRunMode()) turboUp();
    if (e.code === 'KeyE') {
      if (isRunMode()) setGnawHeld(false);
      else { P.chewing = false; P.chewT = 0; }
    }
  });
  addEventListener('blur', () => {
    for (const k in keys) keys[k] = false;
    held.mouse = held.key = false;
    G.turboHeld = G.turboKey = false;
    syncAttack();
    if (G.state === 'play') pause(true);
  });
  // Left button attacks; the canvas never orbits the camera.
  canvas.addEventListener('pointerdown', e => {
    if (e.pointerType === 'touch') return; // touch attacks with its own button
    if (e.button === 0) {
      if (!playAttackOk()) return;
      held.mouse = true; syncAttack();
      if (isRunMode() && P.gnaw) cancelGnaw('attack');
      if (isRunMode()) { noteInput('attack'); bufferInput('attack'); }
      canvas.setPointerCapture(e.pointerId);
    }
  });
  const up = e => { if (e.pointerType !== 'touch' && e.button === 0) { held.mouse = false; syncAttack(); } };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', () => { held.mouse = false; syncAttack(); });
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  // TD-3: with the ortho camera the wheel snaps between TUNE.camera.steps (one notch per ~150 ms).
  let wheelT = 0;
  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    const C = TUNE.camera;
    if (!C.ortho) { G.camWidth = clamp((G.camWidth || C.width) + e.deltaY * 0.015, C.minWidth, C.maxWidth); return; }
    const now = performance.now();
    if (!e.deltaY || now - wheelT < C.stepDebounce * 1000) return;
    wheelT = now;
    G.camWidth = stepFrom(G.camWidth || C.width, C.steps, e.deltaY);
  }, { passive: false });
  addEventListener('pointerdown', audioInit);
  addEventListener('mousemove', e => {
    if (G.touch) return;
    G.mX = e.clientX;
    G.mY = e.clientY;
  });
}
