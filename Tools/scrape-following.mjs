// Scrape a public TikTok account's "Following" list, resolve each to an
// Instagram handle (from bio when present, else best-guess via IG search),
// and append rows directly into the "Huzz finder" Google Sheet.
//
// Usage:
//   node Tools/scrape-following.mjs <target> [limit]
//
// First run pops a visible Chrome window. Log into TikTok AND Instagram in it;
// the session is saved to ~/.huzzfinder/chrome/ so later runs skip login.

import { chromium } from 'playwright';
import { openSheet, profileDir } from './huzz-config.mjs';

// ---------- config ----------
const TARGET = (process.argv[2] || '').replace(/^@/, '');
const LIMIT = Number(process.argv[3] || '10');
if (!/^[A-Za-z0-9._]+$/.test(TARGET) || !Number.isSafeInteger(LIMIT) || LIMIT < 1) {
  throw new Error('Usage: node Tools/scrape-following.mjs <tiktok-handle> [positive-limit]');
}
const IG_APP_ID = '936619743392459'; // public web app id used by instagram.com

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (a, b) => a + Math.floor(Math.random() * (b - a));

// ---------- google sheets ----------
const { sheets, spreadsheetId, range } = openSheet({ intake: true });

async function appendRow(row) {
  await sheets.spreadsheets.values.append({
    spreadsheetId,
    range: range('A1'),
    valueInputOption: 'RAW',
    insertDataOption: 'INSERT_ROWS',
    requestBody: { values: [row] },
  });
}

// Read handles already in the sheet so reruns don't duplicate.
async function existingHandles() {
  const resp = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: range('A2:A'),
  });
  // Column A stores handles as "@name"; strip the @ so it matches bare handles.
  return new Set((resp.data.values || []).map((r) => (r[0] || '').replace(/^@/, '').toLowerCase()));
}

// ---------- login gate ----------
async function waitForCookie(context, domainIncludes, cookieName, label) {
  for (let i = 0; i < 200; i++) { // ~10 min max
    const cookies = await context.cookies();
    if (cookies.some((c) => c.domain.includes(domainIncludes) && c.name === cookieName && c.value)) {
      console.log(`[login] ${label} ✓`);
      return true;
    }
    if (i === 0) console.log(`[login] Waiting for you to log into ${label} in the open window...`);
    await sleep(3000);
  }
  console.log(`[login] Timed out waiting for ${label}.`);
  return false;
}

// ---------- IG resolution ----------
function igFromText(text) {
  if (!text) return null;
  const t = text.replace(/​/g, '');
  let m = t.match(/instagram\.com\/([A-Za-z0-9._]+)/i);
  if (m) return { handle: m[1].replace(/\/$/, ''), basis: 'bio link (instagram.com)', confidence: 'high' };
  m = t.match(/(?:^|\b)(?:ig|insta|instagram)\s*[:\-]?\s*@?([A-Za-z0-9._]{2,30})/i);
  if (m) return { handle: m[1], basis: 'bio text (IG: …)', confidence: 'high' };
  return null;
}

const norm = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

// NOTE: this fetch MUST run from a page already on instagram.com. TikTok pages
// inject a privacy framework that intercepts window.fetch and blocks the call.
async function igSearch(igPage, displayName, handle) {
  const query = displayName || handle;
  try {
    const data = await igPage.evaluate(async ({ q, appId }) => {
      const r = await fetch(
        `https://www.instagram.com/web/search/topsearch/?context=blended&query=${encodeURIComponent(q)}`,
        { headers: { 'x-ig-app-id': appId }, credentials: 'include' }
      );
      if (!r.ok) return { error: r.status };
      return await r.json();
    }, { q: query, appId: IG_APP_ID });

    if (data?.error) return { handle: '', basis: `IG search HTTP ${data.error}`, confidence: '' };
    const users = (data.users || []).map((u) => u.user);
    if (!users.length) return { handle: '', basis: 'IG search: no results', confidence: 'low' };

    const top = users[0];
    const exactName = norm(top.full_name) === norm(displayName) && norm(displayName).length > 2;
    const exactHandle = norm(top.username) === norm(handle);
    let confidence = 'low';
    if (exactHandle || (exactName && top.is_verified)) confidence = 'high';
    else if (exactName || norm(top.username) === norm(displayName)) confidence = 'medium';
    return {
      handle: top.username,
      basis: `IG search top hit (name "${top.full_name}"${top.is_verified ? ', verified' : ''})`,
      confidence,
    };
  } catch (e) {
    return { handle: '', basis: `IG search error: ${e.message}`, confidence: '' };
  }
}

// ---------- TikTok scraping ----------
async function collectFollowing(page, seen = new Set()) {
  await page.goto(`https://www.tiktok.com/@${TARGET}`, { waitUntil: 'domcontentloaded' });
  await sleep(4000);

  // Open the Following modal.
  const followBtn = page.locator('[data-e2e="following-count"], [data-e2e="following"]').first();
  if (!(await followBtn.count())) {
    throw new Error('Could not find the Following count on the profile (page layout changed or profile blocked).');
  }
  await followBtn.click();
  await sleep(2500);

  const dialog = page.locator('div[role="dialog"]').last();
  if (!(await dialog.count())) throw new Error('Following modal did not open (may be private / login-gated).');

  // Collect until we have LIMIT handles NOT already in the sheet.
  const fresh = new Set(); // new handles this run
  let stagnant = 0;
  for (let i = 0; i < 400 && fresh.size < LIMIT && stagnant < 8; i++) {
    const items = await dialog.locator('a[href^="/@"]').all();
    for (const a of items) {
      const href = await a.getAttribute('href');
      const m = href && href.match(/^\/@([A-Za-z0-9._]+)/);
      if (m && !seen.has(m[1].toLowerCase())) fresh.add(m[1]);
    }
    const before = fresh.size;
    await dialog.locator('a[href^="/@"]').last().scrollIntoViewIfNeeded().catch(() => {});
    await page.mouse.wheel(0, 1200);
    await sleep(rand(900, 1600));
    if (fresh.size === before) stagnant++; else stagnant = 0;
  }
  return [...fresh].slice(0, LIMIT);
}

async function scrapeProfile(page, handle) {
  await page.goto(`https://www.tiktok.com/@${handle}`, { waitUntil: 'domcontentloaded' });
  await sleep(rand(1500, 2500));
  const getText = async (sel) => {
    const el = page.locator(sel).first();
    return (await el.count()) ? (await el.innerText()).trim() : '';
  };
  const displayName = await getText('[data-e2e="user-subtitle"]');
  const bio = await getText('[data-e2e="user-bio"]');
  // External link shown under bio (often instagram/linktree)
  let bioLink = '';
  const linkEl = page.locator('[data-e2e="user-link"]').first();
  if (await linkEl.count()) bioLink = (await linkEl.getAttribute('href')) || (await linkEl.innerText());
  return { displayName, bio, bioLink };
}

// ---------- main ----------
(async () => {
  console.log(`[start] target=@${TARGET} limit=${LIMIT}`);
  const context = await chromium.launchPersistentContext(profileDir, {
    headless: false,
    channel: 'chrome', // use real installed Chrome, not bundled Chromium
    viewport: null,
    args: ['--start-maximized', '--disable-blink-features=AutomationControlled'],
  });
  const page = context.pages()[0] || (await context.newPage());

  // Login gate: TikTok then Instagram.
  await page.goto('https://www.tiktok.com/login', { waitUntil: 'domcontentloaded' });
  const tt = await waitForCookie(context, 'tiktok.com', 'sessionid', 'TikTok');
  if (!tt) { await context.close(); process.exit(1); }

  // Dedicated Instagram tab — IG searches run here so TikTok's fetch-blocking
  // privacy framework never touches them.
  const igPage = await context.newPage();
  await igPage.goto('https://www.instagram.com/', { waitUntil: 'domcontentloaded' });
  const ig = await waitForCookie(context, 'instagram.com', 'sessionid', 'Instagram');
  if (!ig) console.log('[warn] Instagram not logged in — IG search will be skipped; bio matches still work.');

  const seen = await existingHandles();
  console.log(`[sheet] ${seen.size} handles already present, will skip those.`);

  let following;
  try {
    following = await collectFollowing(page, seen);
  } catch (e) {
    console.log(`[fatal] ${e.message}`);
    await context.close();
    process.exit(1);
  }
  console.log(`[following] collected ${following.length}: ${following.join(', ')}`);

  let written = 0;
  for (const handle of following) {
    if (seen.has(handle.toLowerCase())) { console.log(`[skip] @${handle} already in sheet`); continue; }
    try {
      const { displayName, bio, bioLink } = await scrapeProfile(page, handle);
      // Prefer an IG handle written in the bio / bio link (high confidence);
      // otherwise fall back to an Instagram search (best guess + flag).
      let ig = igFromText(`${bio}\n${bioLink}`);
      if (!ig) ig = await igSearch(igPage, displayName, handle);
      const row = [
        `@${handle}`,
        displayName || '',
        (bio || '').replace(/\n/g, ' ').slice(0, 500),
        ig.handle ? `@${ig.handle.replace(/^@/, '')}` : '',
        ig.confidence || '',
        ig.basis || '',
        bioLink ? `bio link: ${bioLink}` : '',
      ];
      await appendRow(row);
      written++;
      console.log(`[row ${written}] @${handle} -> IG ${row[3] || '(none)'} [${ig.confidence || '-'}]`);
    } catch (e) {
      await appendRow([`@${handle}`, '', '', '', '', '', `ERROR: ${e.message}`]);
      console.log(`[err] @${handle}: ${e.message}`);
    }
    await sleep(rand(2500, 5000)); // human-paced
  }

  console.log(`[done] wrote ${written} new rows to the sheet.`);
  console.log('[note] Leaving browser open. Close it when ready, or Ctrl+C.');
})();
