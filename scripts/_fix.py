
s=open('scripts/run-mode-test.mjs').read()
kill="for (const e of W.enemies) if (!e.dead) { e.hp = 0; e.dead = true; }"
assert s.count(kill)==3
s=s.replace(kill,"for (const e of W.enemies) if (!e.dead) e.cd = 1e9; // park room enemies (killing them all would clear the room and open the mutation pick, freezing the sim)")
helper = """
// Parked room enemies stay alive so the room never clears mid-check; make sure we are in live combat before a scenario.
async function ensureCombat(room = 1) {
  const okNow = await page.evaluate(() => __scurry.G.state === 'play' && __scurry.run.slice && __scurry.run.slice.phase === 'combat');
  if (okNow) return;
  await page.evaluate(n => { __scurry.skipToRoom(n); }, room);
  await page.waitForFunction(() => __scurry.G.state === 'play' && __scurry.run.slice.phase === 'combat', null, { timeout: T(10000) });
  await page.evaluate(() => { __scurry.god(true); });
}
"""
anchor="// ---- P46-2..P46-11"
s=s.replace(anchor, helper+"\n"+anchor,1)
# call ensureCombat at the start of each scenario iteration
s=s.replace("  for (const [type, dx, kind, R] of ATK_SCENARIOS) {\n","  for (const [type, dx, kind, R] of ATK_SCENARIOS) {\n    await ensureCombat(1);\n",1)
s=s.replace("    for (const [type, dx] of [['mawling', 3.5], ['tick', 2.2], ['crow', 6], ['roach', 0.7], ['shieldrat', 2.0]]) {\n","    for (const [type, dx] of [['mawling', 3.5], ['tick', 2.2], ['crow', 6], ['roach', 0.7], ['shieldrat', 2.0]]) {\n      await ensureCombat(1);\n",1)
# P46-12 loop is inside page.evaluate; handle inside
old12="    for (const [type, dx] of [['roach', 0.7], ['mawling', 1.2], ['shieldrat', 2.0]]) {\n"
assert old12 in s
s=s.replace(old12, old12+"      if (s.G.state !== 'play' || s.run.slice.phase !== 'combat') { s.skipToRoom(1); await new Promise(r => setTimeout(r, 500)); s.god(true); }\n",1)
open('scripts/run-mode-test.mjs','w').write(s)
