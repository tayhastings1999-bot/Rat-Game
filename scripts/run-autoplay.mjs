// Headless run-mode autoplay for balance (milestone 2).
// Drives the QA bot (src/qa/bot.js) through whole Bite, Mutate, Escape runs: it fights, dodges,
// gnaws fresh corpses when hurt, takes random mutation picks and doors, and logs per-run data.
// Usage: npm run build && node scripts/run-autoplay.mjs [runs=20] [profile=expert] [out.json]
import { chromium } from 'playwright-core';
import { preview } from 'vite';
import { writeFileSync } from 'node:fs';

const N = +(process.argv[2] || 20), PROFILE = process.argv[3] || 'expert', OUT = process.argv[4] || '';
const CAP = +(process.env.RUN_CAP || 1500); // sim seconds per run before we call it a timeout
const PORT = +(process.env.PORT || 5197), CLS = (process.env.CLS || 'tank,slinger,sneak,warlock').split(',');
const server = await preview({ preview: { port: PORT, strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
const errors = [];
page.on('pageerror', e => errors.push(e.message));
await page.goto(`http://localhost:${PORT}/?mode=run&debug`, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__scurry);
await page.evaluate(() => { if (__scurry.G.state === 'slots') __scurry.pickSlot(1); __scurry.runMeta.reset(); });

const runs = [];
for (let i = 0; i < N; i++) {
  const cls = CLS[i % CLS.length];
  // A fresh page per run: no state leaks from the last run's bot or summary screen.
  await page.goto(`http://localhost:${PORT}/?mode=run&debug`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__scurry);
  await page.evaluate(() => { if (__scurry.G.state === 'slots') __scurry.pickSlot(1); __scurry.runMeta.reset(); });
  const res = await page.evaluate(async ({ cls, PROFILE, CAP }) => {
    const s = __scurry;
    s.G.god = false;
    s.startRun(cls, { mode: 'run' });
    await new Promise(r => setTimeout(r, 50));
    s.G.testNoSave = true;
    s.qa.start({ profile: PROFILE, goal: 'survive' });
    const roomT = [], doors = [];
    let lastRoom = 0, roomStart = s.run.time, guard = 0;
    while (guard++ < 4000) {
      const st = s.G.state, sl = s.run.slice;
      if (st === 'dead' || st === 'done') break;
      if (s.run.time > CAP) break;
      if (st === 'mutate') {
        if (sl.phase === 'picking') s.pickMutation(Math.floor(Math.random() * 3));
        else if (sl.phase === 'doors') { const i = Math.floor(Math.random() * sl.doors.length); doors.push(sl.doors[i].reward); s.chooseDoor(i); await new Promise(r => setTimeout(r, 30)); }
        continue;
      }
      if (sl.room !== lastRoom) { roomT.push(+(s.run.time - roomStart).toFixed(1)); roomStart = s.run.time; lastRoom = sl.room; }
      // Gnaw when hurt and a fresh corpse is close; the bot keeps E "held" (setGnawHeld is null = held).
      if (s.run.hp < s.st.maxHp * 0.7 && !s.P.gnaw && s.freshCorpseNear(4)) s.tryStartGnaw();
      if (st === 'play') s.qa.bot.on = true;
      const r = s.qa.sim(2);
      if (r === 'dead') break;
      if (st !== 'play' && st !== 'mutate') await new Promise(r => setTimeout(r, 20));
    }
    s.qa.stop();
    const sl = s.run.slice;
    if (sl.room !== lastRoom || s.G.state === 'done' || s.G.state === 'dead') roomT.push(+(s.run.time - roomStart).toFixed(1));
    return { live: s.W.enemies.filter(e => !e.dead).map(e => [e.type, Math.round(e.hp), Math.round(e.x), Math.round(e.z), +e.y.toFixed(1), e.st, e.pT > 0, e.runElite, e.stun > 0]).slice(0, 4), P: [Math.round(s.P.x), Math.round(s.P.z), +s.P.y.toFixed(1)], endState: s.G.state + '/' + sl.phase + '/' + guard, cls, won: s.G.state === 'done', dead: s.G.state === 'dead', room: sl.room, time: +s.run.time.toFixed(1), roomT, picks: sl.picks.slice(), doors, kills: sl.stats.kills, bestCombo: sl.stats.bestCombo, cheese: Math.round(sl.stats.cheese), bossHpLeft: s.G.boss ? +(s.G.boss.hp / s.G.boss.maxHp).toFixed(2) : null, hpEnd: Math.round(s.run.hp), atk: s.atkTotal(), nFlags: s.atkFlags().length, flags: s.atkFlags().slice(0, 4).map(f => ({ kind: f.kind, who: f.who, boss: f.boss, ok: f.ok, alive: f.alive, radiusOk: f.radiusOk, originErr: f.originErr, hitR: f.hitR, markerR: f.markerR, wind: f.wind, min: f.min })) };
  }, { cls, PROFILE, CAP });
  runs.push(res);
  console.log(JSON.stringify(res));
}
const won = runs.filter(r => r.won).length;
const sum = { profile: PROFILE, n: runs.length, clear: +(won / runs.length).toFixed(2), avgRoom: +(runs.reduce((a, r) => a + r.room, 0) / runs.length).toFixed(2), avgTime: Math.round(runs.reduce((a, r) => a + r.time, 0) / runs.length), atk: runs.reduce((x, r) => x + r.atk, 0), flags: runs.reduce((x, r) => x + r.nFlags, 0), errors: errors.slice(0, 3) };
console.log('SUMMARY ' + JSON.stringify(sum));
if (OUT) writeFileSync(OUT, JSON.stringify({ sum, runs }, null, 1));
await browser.close(); server.httpServer.close(); process.exit(0);
