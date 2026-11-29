// End-to-end test: starts a throwaway server, then drives a big screen, an
// iPad and a phone together.  Any failed check or page error fails the run.
//   npm test            (needs: npm install && npx playwright install chromium)
import { chromium, devices } from 'playwright';
import WebSocket from 'ws';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 20000 + Math.floor(Math.random() * 20000);
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'shapescope-test-'));
const R = 'T' + Math.floor(Math.random() * 9000 + 1000);

let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? '  ' + detail : ''}`); if (!ok) failed++; };

const srv = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DATA_DIR, NOTIFY_CMD: '' }, stdio: 'ignore' });
for (let i = 0; i < 50; i++) { try { if ((await fetch(`${BASE}/healthz`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }

// Read a room's state the way a big screen does.
const roomState = (room) => new Promise((resolve) => {
  const w = new WebSocket(`${BASE.replace('http', 'ws')}/ws?room=${room}&role=show`);
  w.on('message', (d) => { const m = JSON.parse(d); if (m.t === 'state') { resolve(m.state); w.close(); } });
});

const browser = await chromium.launch();
const errors = [];
const watch = (p, name) => p.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
try {
  const show = await (await browser.newContext({ viewport: { width: 1280, height: 720 }, acceptDownloads: true })).newPage(); watch(show, 'show');
  await show.goto(`${BASE}/show?room=${R}`);
  check('big screen shows the room code', (await show.textContent('#code')) === R);

  const ipad = await (await browser.newContext({ ...devices['iPad (gen 7) landscape'] })).newPage(); watch(ipad, 'ipad');
  await ipad.goto(`${BASE}/play?room=${R}`);
  await ipad.waitForTimeout(500);

  // Simple mode
  check('simple mode hides grown-up settings', !(await ipad.locator('.grownup').isVisible()));
  check('simple mode shows 3 patterns', (await ipad.locator('#modes button:visible').count()) === 3);
  await ipad.click('#palette button[title="star"]');
  await ipad.click('[data-act=dance]'); await ipad.click('[data-act=dance]'); // spin -> pulse
  await ipad.click('#surprise');
  await ipad.waitForTimeout(300);
  let st = await roomState(R);
  check('shapes reach the server', st.shapes.length >= 4, `${st.shapes.length} shapes`);
  check('dance setting syncs', st.shapes.some((s) => s.m === 'pulse'));
  const before = st.shapes.length;
  await ipad.click('#undo'); await ipad.waitForTimeout(200);
  check('undo removes the last shape', (await roomState(R)).shapes.length === before - 1);

  // Grown-up gate: wrong answer, then right
  const answer = async (n) => { for (const ch of String(n)) await ipad.click(`#gatePad button:text-is("${ch}")`); await ipad.waitForTimeout(250); };
  const sum = async () => (await ipad.textContent('#gateQ')).split('+').map(Number).reduce((a, b) => a + b);
  await ipad.click('#lockBtn');
  await answer((await sum()) + 1);
  check('wrong answer keeps it locked', !(await ipad.evaluate(() => document.body.classList.contains('adv'))));
  await answer(await sum());
  check('right answer unlocks', await ipad.evaluate(() => document.body.classList.contains('adv')));
  check('all 7 patterns visible', (await ipad.locator('#modes button:visible').count()) === 7);

  // Drawing
  await ipad.click('#palette button[title="Draw with your finger"]');
  const box = await ipad.locator('#stage').boundingBox();
  await ipad.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.7); await ipad.mouse.down();
  for (let i = 0; i <= 15; i++) await ipad.mouse.move(box.x + box.width * (0.2 + i * 0.03), box.y + box.height * (0.7 - Math.sin(i / 3) * 0.1));
  await ipad.mouse.up();
  await ipad.click('#palette button[title="Draw with your finger"]');
  // Photo
  await ipad.setInputFiles('#photoInput', path.join(ROOT, 'public', 'og.png'));
  await ipad.waitForTimeout(800);
  st = await roomState(R);
  check('drawing saved as a stroke', st.shapes.some((s) => s.k === 'stroke'));
  check('photo added', st.shapes.some((s) => s.k === 'photo') && Object.keys(st.images).length === 1);

  // Pattern, gallery
  await ipad.click('#modes button:has-text("Kaleido ∞")');
  await ipad.click('#saveGallery'); await ipad.waitForTimeout(400);
  check('gallery saves a picture', (await ipad.locator('.gitem').count()) === 1);
  check('pattern change syncs', (await roomState(R)).mode === 'tri');

  // Corners: a second device is held to its own quarter
  await ipad.click('.tog[data-set=zones]');
  const phone = await (await browser.newContext({ ...devices['iPhone 13'] })).newPage(); watch(phone, 'phone');
  await phone.goto(`${BASE}/play?room=${R}`); await phone.waitForTimeout(700);
  check('second device gets a corner', /your corner/.test(await phone.textContent('#corner')));
  await phone.click('#palette button[title="square"]'); await phone.waitForTimeout(300);
  const sq = (await roomState(R)).shapes.at(-1);
  check('server keeps it in that corner', sq.k === 'square' && sq.z === 1 && sq.x >= 0.5 && sq.y <= 0.5);
  await ipad.click('.tog[data-set=zones]');

  // Copy game, solved by a raw client
  await ipad.click('#gameBtns button:text-is("Easy")'); await ipad.waitForTimeout(400);
  check('game target shows on the big screen', await show.locator('#target').isVisible());
  const solver = new WebSocket(`${BASE.replace('http', 'ws')}/ws?room=${R}&role=play`);
  await new Promise((r) => solver.on('message', (d) => { const m = JSON.parse(d); if (m.t === 'state') { for (const t of m.state.game.target) solver.send(JSON.stringify({ t: 'add', s: { ...t, id: 'solve' + t.id } })); r(); } }));
  await show.waitForTimeout(600);
  check('win banner on the big screen', await show.locator('#yay').isVisible());
  check('next picture button on the controller', await ipad.locator('#nextLevel').isVisible());
  solver.close();

  // Poster download
  const [dl] = await Promise.all([show.waitForEvent('download'), show.keyboard.press('p')]);
  check('poster downloads', /\.png$/.test(dl.suggestedFilename()));

  // Suggestion form, then the rate limit
  await ipad.locator('.credit .suggest').scrollIntoViewIfNeeded();
  await ipad.click('.credit .suggest');
  await ipad.fill('#sgText', 'Test suggestion');
  await ipad.press('#sgText', 'Backspace');
  await ipad.click('#sgSend'); await ipad.waitForTimeout(500);
  check('suggestion sends', /Sent/.test(await ipad.textContent('#sgMsg')));
  const codes = [];
  for (let i = 0; i < 5; i++) codes.push((await fetch(`${BASE}/api/suggest`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'rate ' + i }) })).status);
  check('suggestions are rate limited', codes.at(-1) === 429, codes.join(','));
  const saved = fs.readFileSync(path.join(DATA_DIR, 'suggestions.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  check('suggestion saved with device type', saved[0].text === 'Test suggestio' && saved[0].device.startsWith('iPad'));

  // Music mode: no microphone gives a clear message instead of failing silently
  await ipad.click('.tog[data-set=music]'); await show.waitForTimeout(400);
  check('music mode asks the big screen to listen', await show.locator('#askMic').isVisible());
  await show.click('#askMic'); await show.waitForTimeout(1200);
  check('missing microphone is explained', /microphone/i.test(await show.textContent('#askMic')) && await show.locator('#askMic.err').count() === 1);
  // ...and with a (fake, beeping) microphone the meter reacts and the prompt goes away
  const micBrowser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  try {
    const ms = await (await micBrowser.newContext({ viewport: { width: 1280, height: 720 }, permissions: ['microphone'] })).newPage(); watch(ms, 'mic show');
    await ms.goto(`${BASE}/show?room=${R}`); await ms.waitForTimeout(500);
    await ms.click('#askMic'); await ms.waitForTimeout(2500);
    const bars = [];
    for (let i = 0; i < 30; i++) { bars.push(await ms.evaluate(() => document.querySelectorAll('#micMeter i.on').length)); await ms.waitForTimeout(100); }
    check('microphone starts and the meter shows', await ms.locator('#micMeter').isVisible() && !(await ms.locator('#askMic').isVisible()));
    check('meter reacts to sound', Math.max(...bars) >= 2, `bars seen: ${[...new Set(bars)].sort().join(',')}`);
  } finally { await micBrowser.close(); }
  await ipad.click('.tog[data-set=music]');

  // Video page + byte ranges
  const vid = await (await browser.newContext({ ...devices['iPhone 13'] })).newPage(); watch(vid, 'video');
  await vid.goto(`${BASE}/video`);
  check('video page has the video', await vid.locator('video').count() === 1);
  const range = await fetch(`${BASE}/promo.mp4`, { headers: { Range: 'bytes=0-1' } });
  check('video answers byte ranges', range.status === 206);
} catch (e) {
  check('test run', false, e.message.split('\n')[0]);
} finally {
  await browser.close();
  srv.kill();
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
}
check('no page errors', errors.length === 0, errors.join(' | '));
console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
