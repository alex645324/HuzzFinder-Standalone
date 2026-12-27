import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { homedir } from 'node:os';
import { google } from 'googleapis';

export const projectDir = fileURLToPath(new URL('..', import.meta.url));
const localDir = resolve(homedir(), '.huzzfinder');
export const profileDir = process.env.HUZZ_CHROME_PROFILE || resolve(localDir, 'chrome');
export const workDir = resolve(localDir, 'work');

export function openSheet({ intake = false, readOnly = false } = {}) {
  const spreadsheetId = process.env.HUZZ_SHEET_ID?.trim();
  if (!spreadsheetId || !process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    throw new Error('Set HUZZ_SHEET_ID and GOOGLE_APPLICATION_CREDENTIALS. See README.md for setup.');
  }

  const catalogTab = process.env.HUZZ_CATALOG_TAB?.trim() || 'Profiles';
  const intakeTab = process.env.HUZZ_INTAKE_TAB?.trim() || 'Intake';
  if (intake && catalogTab.toLowerCase() === intakeTab.toLowerCase()) {
    throw new Error('Use separate tabs for the searchable catalog and scraping intake.');
  }
  const tab = (intake ? intakeTab : catalogTab).replaceAll("'", "''");
  const scope = 'https://www.googleapis.com/auth/spreadsheets';
  const auth = new google.auth.GoogleAuth({
    scopes: [readOnly ? scope + '.readonly' : scope],
  });

  return {
    sheets: google.sheets({ version: 'v4', auth }),
    spreadsheetId,
    range: (cells) => `'${tab}'!${cells}`,
  };
}
