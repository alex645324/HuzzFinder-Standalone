(function () {
  'use strict';

  function parseCsv(text) {
    const rows = [];
    let row = [];
    let field = '';
    let quoted = false;
    let closedQuote = false;

    for (let index = 0; index < text.length; index++) {
      const char = text[index];
      if (quoted) {
        if (char === '"' && text[index + 1] === '"') {
          field += '"';
          index++;
        } else if (char === '"') {
          quoted = false;
          closedQuote = true;
        } else {
          field += char;
        }
      } else if (char === ',' || char === '\n' || char === '\r') {
        row.push(field);
        field = '';
        closedQuote = false;
        if (char !== ',') {
          rows.push(row);
          row = [];
          if (char === '\r' && text[index + 1] === '\n') index++;
        }
      } else if (char === '"' && field === '' && !closedQuote) {
        quoted = true;
      } else if (char === '"' || closedQuote) {
        throw new Error('Invalid CSV quoting. Export the sheet again as a CSV.');
      } else {
        field += char;
      }
    }

    if (quoted) throw new Error('A quoted CSV value is missing its closing quote.');
    row.push(field);
    rows.push(row);
    return rows.filter((values) => values.some((value) => value.trim()));
  }

  function csvProfiles(text) {
    const [headers = [], ...rows] = parseCsv(text);
    const columns = new Map(headers.map((header, index) => [
      header.trim().toLowerCase().replace(/[\s_-]/g, ''),
      index,
    ]));
    if (!columns.has('handle')) throw new Error('The CSV needs a handle column.');

    return rows.map((row) => {
      const value = (name) => row[columns.get(name)] || '';
      return {
        handle: value('handle'),
        name: value('name'),
        bio: value('bio'),
        status: value('status'),
        notes: value('notes'),
        pic: value('pic'),
        found: Array.from({ length: 3 }, (_, index) => {
          const prefix = 'found' + (index + 1);
          return {
            handle: value(prefix + 'handle'),
            name: value(prefix + 'name'),
            bio: value(prefix + 'bio'),
          };
        }).filter((profile) => profile.handle.trim()),
      };
    });
  }

  const clean = (value) => typeof value === 'string' ? value.trim() : '';

  function normalizeProfile(profile) {
    const handle = clean(profile?.handle).replace(/^@/, '');
    if (!/^[A-Za-z0-9._]{1,30}$/.test(handle) || handle === '.' || handle === '..') {
      throw new Error('Each profile needs a valid Instagram username.');
    }

    return {
      handle,
      name: clean(profile.name),
      bio: clean(profile.bio),
    };
  }

  function normalizeProfiles(profiles) {
    if (!Array.isArray(profiles)) throw new Error('The JSON file must contain an array of profiles.');

    return profiles.map((profile) => {
      const normalized = normalizeProfile(profile);
      const pic = clean(profile.pic);
      return {
        ...normalized,
        status: clean(profile.status),
        notes: clean(profile.notes),
        pic: /^assets\/huzz\/[A-Za-z0-9_.-]+\.(?:jpe?g|png|webp)$/i.test(pic) ? pic : '',
        found: Array.isArray(profile.found) ? profile.found.map(normalizeProfile) : [],
      };
    });
  }

  window.HuzzImport = {
    normalizeProfiles,
    parse(text, filename) {
      const content = text.replace(/^\uFEFF/, '');
      return normalizeProfiles(/\.json$/i.test(filename) ? JSON.parse(content) : csvProfiles(content));
    },
  };
})();
