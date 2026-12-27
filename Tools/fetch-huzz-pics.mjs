// Download each account's IG profile picture into assets/huzz/ and write a
// handle->localpath map (assets/huzz/pics.json) for the data build to read.
// Logged-in; paced; auto-stops if Instagram starts blocking.

import { chromium } from 'playwright';
import { openSheet, projectDir, profileDir } from './huzz-config.mjs';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'fs';
import { resolve } from 'path';

const IG_APP_ID = '936619743392459';
const PIC_DIR = resolve(projectDir, 'assets', 'huzz');
const MAP_FILE = resolve(PIC_DIR, 'pics.json');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (a, b) => a + Math.floor(Math.random() * (b - a));
const safe = (h) => h.replace(/[^A-Za-z0-9._-]/g, '_');
mkdirSync(PIC_DIR, { recursive: true });

const { sheets, spreadsheetId, range } = openSheet({ readOnly: true });

async function allHandles() {
  const r = await sheets.spreadsheets.values.get({ spreadsheetId, range: range('A2:N') });
  const set = new Set();
  for (const row of r.data.values || []) {
    for (const idx of [0, 5, 8, 11]) {
      const v = (row[idx] || '').replace(/^@/, '').trim();
      if (v) set.add(v);
    }
  }
  return [...set];
}

async function picUrl(igPage, handle) {
  return await igPage.evaluate(async ({ h, appId }) => {
    const r = await fetch(`https://www.instagram.com/api/v1/users/web_profile_info/?username=${encodeURIComponent(h)}`,
      { headers: { 'x-ig-app-id': appId }, credentials: 'include' });
    if (!r.ok) return { error: r.status };
    const u = (await r.json())?.data?.user;
    return u ? { url: u.profile_pic_url_hd || u.profile_pic_url || '' } : { error: 'no-user' };
  }, { h: handle, appId: IG_APP_ID });
}

(async () => {
  const handles = await allHandles();
  const map = existsSync(MAP_FILE) ? JSON.parse(readFileSync(MAP_FILE, 'utf8')) : {};
  console.log(`[start] ${handles.length} handles; ${Object.keys(map).length} already cached`);

  const context = await chromium.launchPersistentContext(profileDir, {
    headless: false, channel: 'chrome', viewport: { width: 1100, height: 800 },
    args: ['--disable-blink-features=AutomationControlled'],
  });
  const igPage = context.pages()[0] || (await context.newPage());
  await igPage.goto('https://www.instagram.com/', { waitUntil: 'domcontentloaded' });
  await sleep(2500);

  let done = 0, consec = 0;
  for (const h of handles) {
    const rel = `assets/huzz/${safe(h)}.jpg`;
    if (map[h] && existsSync(resolve(projectDir, rel))) { continue; } // skip cached
    const res = await picUrl(igPage, h);
    if (res.error === 401 || res.error === 429) { console.log(`[BLOCKED] HTTP ${res.error} — stopping`); break; }
    if (res.error || !res.url) { console.log(`  [no pic] @${h} (${res.error || 'empty'})`); consec++; if (consec >= 10) { console.log('[BLOCKED] 10 fails — stopping'); break; } await sleep(rand(1200, 2200)); continue; }
    consec = 0;
    try {
      const img = await fetch(res.url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
      const buf = Buffer.from(await img.arrayBuffer());
      writeFileSync(resolve(projectDir, rel), buf);
      map[h] = rel;
      done++;
      if (done % 10 === 0) writeFileSync(MAP_FILE, JSON.stringify(map, null, 2)); // checkpoint
      console.log(`  [${done}] @${h} -> ${rel} (${Math.round(buf.length / 1024)}kb)`);
    } catch (e) {
      console.log(`  [dl fail] @${h}: ${e.message}`);
    }
    await sleep(rand(1100, 2200));
  }

  writeFileSync(MAP_FILE, JSON.stringify(map, null, 2));
  console.log(`[done] downloaded ${done} new pics; ${Object.keys(map).length} total in map`);
  await context.close();
})();
