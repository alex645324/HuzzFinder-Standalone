// PHASE B: for the eyeballed picks, fetch name+bio and write them into F–N of
// each source's row (Found1/2/3 = handle, name, bio).

import { chromium } from 'playwright';
import { openSheet, profileDir } from './huzz-config.mjs';
import { readFileSync } from 'fs';

const IG_APP_ID = '936619743392459';

const input = process.argv[2];
if (!input) throw new Error('Usage: node Tools/write-found.mjs <picks.json>');
const PICKS = JSON.parse(readFileSync(input, 'utf8'));
const isHandle = (value) => typeof value === 'string' && /^[A-Za-z0-9._]+$/.test(value);
if (!PICKS || typeof PICKS !== 'object' || Array.isArray(PICKS) ||
    Object.entries(PICKS).some(([source, picks]) => !isHandle(source) ||
      !Array.isArray(picks) || picks.length > 3 || !picks.every(isHandle))) {
  throw new Error('Provide an object mapping each source handle to up to three related handles.');
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const { sheets, spreadsheetId, range } = openSheet();

async function fetchProfile(igPage, handle) {
  return await igPage.evaluate(async ({ h, appId }) => {
    const r = await fetch(`https://www.instagram.com/api/v1/users/web_profile_info/?username=${encodeURIComponent(h)}`,
      { headers: { 'x-ig-app-id': appId }, credentials: 'include' });
    if (!r.ok) return { error: r.status };
    const u = (await r.json())?.data?.user;
    return u ? { fullName: u.full_name || '', bio: (u.biography || '').replace(/\n/g, ' ') } : { error: 'no-user' };
  }, { h: handle, appId: IG_APP_ID });
}

(async () => {
  // map source handle -> sheet row
  const colA = await sheets.spreadsheets.values.get({ spreadsheetId, range: range('A2:A') });
  const rowOf = {};
  (colA.data.values || []).forEach((r, i) => { rowOf[(r[0] || '').replace(/^@/, '').toLowerCase()] = i + 2; });

  const context = await chromium.launchPersistentContext(profileDir, {
    headless: false, channel: 'chrome', viewport: { width: 1280, height: 900 },
    args: ['--disable-blink-features=AutomationControlled'],
  });
  const igPage = context.pages()[0] || (await context.newPage());
  await igPage.goto('https://www.instagram.com/', { waitUntil: 'domcontentloaded' });
  await sleep(2500);

  for (const [source, picks] of Object.entries(PICKS)) {
    const row = rowOf[source.toLowerCase()];
    if (!row) { console.log(`[skip] source @${source} not found in sheet`); continue; }
    const found = [];
    for (const h of picks) {
      const p = await fetchProfile(igPage, h);
      found.push(`@${h}`, p.fullName || '', p.bio || '');
      console.log(`  @${source} <- @${h} (${p.fullName || 'no name'})`);
      await sleep(1500);
    }
    // F–N = 9 cells
    await sheets.spreadsheets.values.update({
      spreadsheetId,
      range: range(`F${row}:N${row}`),
      valueInputOption: 'RAW',
      requestBody: { values: [Array.from({ length: 9 }, (_, index) => found[index] || '')] },
    });
    console.log(`[written] @${source} row ${row}`);
  }
  console.log('[done]');
  await context.close();
})();
