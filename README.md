# HuzzFinder

Open [index.html](index.html) in a browser. Choose **Download CSV template**, add your own Instagram usernames, save as CSV, then choose **Import profiles**. You can also export a Google Sheets tab as CSV and import that file. The browser reads the file locally and keeps it until the page reloads. This workflow needs no installs, credentials, or social media login.

The CSV needs a header named `handle`. The template includes optional name, bio, status, notes, and fields for up to three related profiles. Search by username, name, or keywords in the profile text. Usernames work with or without an @ prefix.

You can also import a JSON array. Each entry needs a `handle` and can include `name`, `bio`, `status`, `notes`, and a `found` array of related entries with their own `handle`, `name`, and `bio`. For profile photos served alongside the app, put images in `assets/huzz/` and use a matching relative path in the optional `pic` field.

## Optional Google Sheets export

Use this if you want a static site to load your catalog automatically.

1. In a spreadsheet you control, create a **Profiles** tab. Paste the headers from [profiles-template.csv](profiles-template.csv) in A1:N1 in that order and put your profiles starting in row 2.
2. Enable the Google Sheets API for your Google Cloud project and share the spreadsheet with your service account. Grant viewer access for exports or editor access for scripts that write to the sheet. Keep its credentials JSON outside the project folder.
3. From this directory, run `npm ci`. Copy `.env.huzz.example` to `.env.huzz` and fill in `HUZZ_SHEET_ID` and the absolute path to your credentials in `GOOGLE_APPLICATION_CREDENTIALS`.
4. With Node.js 20.6 or newer, run `node --env-file=.env.huzz Tools/build-huzz-data.mjs`. Reload **index.html** to see the exported data.

The export replaces `huzz-data.js` with the current snapshot. Hosting that file makes all profiles in it accessible to site visitors. Use browser import for a catalog you want to keep local to the open page.

## Optional profile collection tools

These tools use a local Chrome session. The default browser profile and candidate screenshots are saved under `~/.huzzfinder/`. Log in to your own accounts when Chrome opens.

For TikTok discovery and Instagram verification, create an **Intake** tab with these headers in order:

```text
TikTok handle,TikTok name,TikTok bio,Instagram handle,Confidence,Match source,Notes,IG display name,IG bio,IG status
```

Review that tab and copy the Instagram handle, name, bio, status, and any notes you want to keep to the first five columns of **Profiles**. This lets you choose which entries become searchable.

| Script | Inputs and output |
| --- | --- |
| `scrape-following.mjs` | A TikTok username and optional limit. Writes candidates to **Intake**. |
| `confirm-igs.mjs` | A text file with one Instagram profile URL per line. Writes verification results to **Intake**. |
| `scrape-ig-following.mjs` | One or more source Instagram usernames. Saves candidate screenshots and a manifest locally. |
| `write-found.mjs` | A JSON file that maps each source username to up to three related usernames, all without @. Updates the related profiles in **Profiles**. |
| `fetch-huzz-pics.mjs` | Reads **Profiles** and saves pictures to `assets/huzz/`. Run the export afterward to include them. |

Run each script as `node --env-file=.env.huzz Tools/<script> [arguments]`.
