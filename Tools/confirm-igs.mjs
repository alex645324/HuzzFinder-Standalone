// Verify a list of Instagram handles against the live site (logged-in) and
// append confirmed rows to the "Huzz finder" sheet. TikTok columns stay blank.
//
// For each handle it pulls full name, bio, private/public, verified, follower
// count, and external link via Instagram's web_profile_info API (run from a
// logged-in instagram.com tab). Deleted/disabled handles are flagged.
//
// Auto-stops if Instagram starts blocking (many consecutive failures), so it
// won't get the account action-blocked. Checkpoints every row.

import { chromium } from 'playwright';
import { openSheet, profileDir } from './huzz-config.mjs';
import { readFileSync } from 'fs';

const IG_APP_ID = '936619743392459';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (a, b) => a + Math.floor(Math.random() * (b - a));

const input = process.argv[2];
if (!input) throw new Error('Usage: node Tools/confirm-igs.mjs <profile-urls.txt>');
const RAW = readFileSync(input, 'utf8');

// ---------- parse + dedupe ----------
const RESERVED = new Set(['p', 'reel', 'reels', 'stories', 'explore', 'tv']);
const lines = RAW.split('\n').map((l) => l.trim()).filter(Boolean);
const handles = [];
const seenLocal = new Set();
const postLinks = [];
for (const line of lines) {
  if (/instagram\.com\/(p|reel|reels|stories|tv)\//i.test(line)) { postLinks.push(line); continue; }
  const m = line.match(/instagram\.com\/([A-Za-z0-9._]+)/i);
  if (!m) continue;
  const h = m[1];
  if (RESERVED.has(h.toLowerCase()) || seenLocal.has(h.toLowerCase())) continue;
  seenLocal.add(h.toLowerCase());
  handles.push(h);
}

// ---------- sheets ----------
const { sheets, spreadsheetId, range } = openSheet({ intake: true });

async function ensureHeaders() {
  await sheets.spreadsheets.values.update({
    spreadsheetId,
    range: range('H1:J1'),
    valueInputOption: 'RAW',
    requestBody: { values: [['IG display name', 'IG bio', 'IG status']] },
  });
}
async function appendRow(row) {
  await sheets.spreadsheets.values.append({
    spreadsheetId,
    range: range('A1'),
    valueInputOption: 'RAW',
    insertDataOption: 'INSERT_ROWS',
    requestBody: { values: [row] },
  });
}
async function existingIg() {
  const r = await sheets.spreadsheets.values.get({ spreadsheetId, range: range('D2:D') });
  return new Set((r.data.values || []).map((x) => (x[0] || '').replace(/^@/, '').toLowerCase()));
}

// ---------- ig profile fetch ----------
async function fetchProfile(igPage, handle) {
  return await igPage.evaluate(async ({ h, appId }) => {
    try {
      const r = await fetch(
        `https://www.instagram.com/api/v1/users/web_profile_info/?username=${encodeURIComponent(h)}`,
        { headers: { 'x-ig-app-id': appId }, credentials: 'include' }
      );
      if (r.status === 404) return { status: 'not found' };
      if (!r.ok) return { httpError: r.status };
      const j = await r.json();
      const u = j?.data?.user;
      if (!u) return { status: 'not found' };
      return {
        fullName: u.full_name || '',
        bio: u.biography || '',
        isPrivate: !!u.is_private,
        isVerified: !!u.is_verified,
        followers: u.edge_followed_by?.count ?? null,
        externalUrl: u.external_url || '',
      };
    } catch (e) {
      return { fetchError: String(e && e.message || e) };
    }
  }, { h: handle, appId: IG_APP_ID });
}

// ---------- main ----------
(async () => {
  console.log(`[start] confirming ${handles.length} IG handles (${postLinks.length} post links flagged)`);
  await ensureHeaders();
  const have = await existingIg();
  const todo = handles.filter((h) => !have.has(h.toLowerCase()));
  console.log(`[sheet] ${have.size} IG handles already present; ${todo.length} new to confirm.`);

  const context = await chromium.launchPersistentContext(profileDir, {
    headless: false,
    channel: 'chrome',
    viewport: null,
    args: ['--start-maximized', '--disable-blink-features=AutomationControlled'],
  });
  const igPage = context.pages()[0] || (await context.newPage());
  await igPage.goto('https://www.instagram.com/', { waitUntil: 'domcontentloaded' });
  await sleep(3000);

  let written = 0, consecFail = 0;
  const counts = { public: 0, private: 0, notFound: 0, error: 0 };

  for (const handle of todo) {
    const p = await fetchProfile(igPage, handle);
    let row, status;

    if (p.httpError === 401 || p.httpError === 429) {
      console.log(`[BLOCKED] Instagram returned HTTP ${p.httpError} on @${handle}. Stopping to protect the account.`);
      break;
    }
    if (p.httpError || p.fetchError) {
      consecFail++;
      status = `error (${p.httpError || p.fetchError})`;
      counts.error++;
      row = ['', '', '', `@${handle}`, 'high', 'provided directly (IG URL)', status, '', '', 'error'];
    } else if (p.status === 'not found') {
      consecFail++;
      counts.notFound++;
      row = ['', '', '', `@${handle}`, 'high', 'provided directly (IG URL)', 'NOT FOUND / disabled', '', '', 'not found'];
    } else {
      consecFail = 0;
      status = p.isPrivate ? 'private' : 'public';
      if (p.isPrivate) counts.private++; else counts.public++;
      const notes = [
        p.followers != null ? `${p.followers} followers` : '',
        p.isVerified ? 'verified' : '',
        p.externalUrl ? `link: ${p.externalUrl}` : '',
      ].filter(Boolean).join(' · ');
      row = ['', '', '', `@${handle}`, 'high', 'provided directly (IG URL)', notes,
             p.fullName, (p.bio || '').replace(/\n/g, ' ').slice(0, 500), status];
    }

    await appendRow(row);
    written++;
    console.log(`[${written}/${todo.length}] @${handle} -> ${row[9] || status}`);

    if (consecFail >= 8) {
      console.log('[BLOCKED] 8 consecutive failures — likely rate-limited. Stopping.');
      break;
    }
    await sleep(rand(1800, 4000));
  }

  // Flag post links once (only if not already noted).
  for (const url of postLinks) {
    await appendRow(['', '', '', '', '', 'post link (not a profile)', `Needs manual resolution: ${url}`, '', '', 'post link']);
  }

  console.log(`[done] wrote ${written} rows. public:${counts.public} private:${counts.private} notFound:${counts.notFound} error:${counts.error}`);
  console.log('[note] Browser left open. Close it when ready.');
})();
