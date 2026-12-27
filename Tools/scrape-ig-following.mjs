// PHASE A: for each source IG handle, pull its "following" list (logged-in),
// drop verified accounts + anyone already in the sheet, and screenshot the top
// candidates so they can be eyeballed for gender. Writes a manifest JSON.
//
// Usage: node Tools/scrape-ig-following.mjs <instagram-handle> [...]

import { chromium } from 'playwright';
import { openSheet, profileDir, workDir } from './huzz-config.mjs';
import { mkdirSync, writeFileSync } from 'fs';
import { resolve } from 'path';

const IG_APP_ID = '936619743392459';
const OUT_DIR = resolve(workDir, 'shots');
const BUFFER = 8; // candidates to screenshot per source

const SOURCES = process.argv.slice(2).map((handle) => handle.replace(/^@/, ''));
if (!SOURCES.length || SOURCES.some((handle) => !/^[A-Za-z0-9._]+$/.test(handle))) {
  throw new Error('Usage: node Tools/scrape-ig-following.mjs <instagram-handle> [...]');
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (a, b) => a + Math.floor(Math.random() * (b - a));
const { sheets, spreadsheetId, range } = openSheet({ readOnly: true });
mkdirSync(OUT_DIR, { recursive: true });

async function sheetHandles() {
  // column A = source handles; also scan F,I,L (found handles) to avoid dupes.
  const r = await sheets.spreadsheets.values.get({ spreadsheetId, range: range('A2:N') });
  const set = new Set();
  for (const row of r.data.values || []) {
    for (const idx of [0, 5, 8, 11]) {
      const v = (row[idx] || '').replace(/^@/, '').toLowerCase();
      if (v) set.add(v);
    }
  }
  return set;
}

async function getUserId(igPage, handle) {
  return await igPage.evaluate(async ({ h, appId }) => {
    const r = await fetch(`https://www.instagram.com/api/v1/users/web_profile_info/?username=${encodeURIComponent(h)}`,
      { headers: { 'x-ig-app-id': appId }, credentials: 'include' });
    if (!r.ok) return { error: r.status };
    const j = await r.json();
    const u = j?.data?.user;
    return u ? { id: u.id, isPrivate: u.is_private } : { error: 'no-user' };
  }, { h: handle, appId: IG_APP_ID });
}

async function getFollowing(igPage, userId) {
  return await igPage.evaluate(async ({ id, appId }) => {
    const r = await fetch(`https://www.instagram.com/api/v1/friendships/${id}/following/?count=50`,
      { headers: { 'x-ig-app-id': appId }, credentials: 'include' });
    if (!r.ok) return { error: r.status };
    const j = await r.json();
    return { users: (j.users || []).map((u) => ({ username: u.username, full_name: u.full_name, is_private: u.is_private, is_verified: u.is_verified })) };
  }, { id: userId, appId: IG_APP_ID });
}

(async () => {
  console.log(`[start] Phase A — sources: ${SOURCES.join(', ')}`);
  const have = await sheetHandles();
  const context = await chromium.launchPersistentContext(profileDir, {
    headless: false, channel: 'chrome', viewport: { width: 1280, height: 900 },
    args: ['--disable-blink-features=AutomationControlled'],
  });
  const igPage = context.pages()[0] || (await context.newPage());
  await igPage.goto('https://www.instagram.com/', { waitUntil: 'domcontentloaded' });
  await sleep(3000);

  const manifest = [];
  const pickedGlobal = new Set();

  for (const source of SOURCES) {
    const info = await getUserId(igPage, source);
    if (info.error) { console.log(`[${source}] cannot resolve (${info.error}) — skipping`); continue; }
    const fol = await getFollowing(igPage, info.id);
    if (fol.error) { console.log(`[${source}] following not readable (HTTP ${fol.error}) — likely private/hidden — skipping`); continue; }
    if (!fol.users.length) { console.log(`[${source}] following list empty/hidden — skipping`); continue; }

    // filter: drop verified, drop already-in-sheet, drop dupes within run
    const cands = fol.users.filter((u) =>
      !u.is_verified &&
      !have.has(u.username.toLowerCase()) &&
      !pickedGlobal.has(u.username.toLowerCase()) &&
      u.username.toLowerCase() !== source.toLowerCase()
    ).slice(0, BUFFER);

    console.log(`[${source}] ${fol.users.length} following, ${cands.length} candidates after filtering`);

    let n = 0;
    for (const c of cands) {
      n++;
      pickedGlobal.add(c.username.toLowerCase());
      const file = `${OUT_DIR}/cand_${source}_${String(n).padStart(2, '0')}_${c.username}.png`;
      try {
        await igPage.goto(`https://www.instagram.com/${c.username}/`, { waitUntil: 'domcontentloaded' });
        await sleep(rand(2500, 3800));
        await igPage.screenshot({ path: file });
      } catch (e) {
        console.log(`  [shot fail] @${c.username}: ${e.message}`);
      }
      manifest.push({ source, order: n, username: c.username, full_name: c.full_name, is_private: c.is_private, shot: file });
      console.log(`  [${n}] @${c.username} (${c.full_name || 'no name'})${c.is_private ? ' [private]' : ''}`);
      await sleep(rand(1500, 2800));
    }
  }

  const manifestPath = resolve(workDir, 'candidates.json');
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  console.log(`[done] ${manifest.length} candidates screenshotted. Manifest -> ${manifestPath}`);
  await context.close();
})();
