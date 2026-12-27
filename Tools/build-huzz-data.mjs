// Pull the Huzz finder sheet into huzz-data.js (window.HUZZ_DATA = [...]) so the
// static search page can read it with no server / no API key. Re-run to refresh.

import { openSheet, projectDir } from './huzz-config.mjs';
import { readFileSync, writeFileSync } from 'fs';
import { resolve } from 'path';

const OUT = resolve(projectDir, 'huzz-data.js');
const MAP_FILE = resolve(projectDir, 'assets', 'huzz', 'pics.json');
let PICS = {};
try { PICS = JSON.parse(readFileSync(MAP_FILE, 'utf8')); } catch { /* no pics yet */ }
const picOf = (h) => PICS[h] || PICS[(h || '').replace(/^@/, '')] || '';

const { sheets, spreadsheetId, range } = openSheet({ readOnly: true });

const clean = (s) => (s || '').toString().trim();

(async () => {
  const r = await sheets.spreadsheets.values.get({ spreadsheetId, range: range('A2:N') });
  const rows = r.data.values || [];
  const data = rows
    .filter((row) => clean(row[0]))
    .map((row) => {
      const found = [];
      for (const [h, n, b] of [[5, 6, 7], [8, 9, 10], [11, 12, 13]]) {
        const handle = clean(row[h]).replace(/^@/, '');
        if (handle) found.push({ handle, name: clean(row[n]), bio: clean(row[b]), pic: picOf(handle) });
      }
      const handle = clean(row[0]).replace(/^@/, '');
      return {
        handle,
        name: clean(row[1]),
        bio: clean(row[2]),
        status: clean(row[3]),
        notes: clean(row[4]),
        pic: picOf(handle),
        found,
      };
    });
  writeFileSync(OUT, 'window.HUZZ_DATA = ' + JSON.stringify(data) + ';\n');
  const withFinds = data.filter((d) => d.found.length).length;
  console.log(`wrote ${data.length} sources (${withFinds} with follows added) -> huzz-data.js`);
})();
