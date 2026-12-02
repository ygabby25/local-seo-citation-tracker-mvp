const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { test } = require('node:test');
const Database = require('better-sqlite3');
const { openDb } = require('../server/db');
const { createApp } = require('../server/app');
const { normalizeAddress } = require('../server/normalize');
const { exportCitations, parseCitations } = require('../server/citation-csv');

test('Canadian NAP recognizes province, postal, French streets and unit conventions', () => {
  const ontario = 'Suite #402, 123 Main Street West, Mississauga, Ontario L5B 1A1, Canada';
  assert.equal(normalizeAddress(ontario), normalizeAddress('402-123 Main St W, Mississauga ON L5B1A1'));
  assert.notEqual(normalizeAddress(ontario), normalizeAddress('403-123 Main St W, Mississauga ON L5B1A1'));
  assert.notEqual(normalizeAddress(ontario), normalizeAddress('123 Main St W, Mississauga ON L5B1A1'));
  assert.notEqual(normalizeAddress(ontario), normalizeAddress('402-123 Main St W, Mississauga ON L5B1A2'));
  assert.notEqual(normalizeAddress(ontario), normalizeAddress('402-123 Main St W, Mississauga QC L5B1A1'));
  assert.equal(
    normalizeAddress('Appartement 4, 123 boulevard René-Lévesque Ouest, Montréal (Québec) H2Z 1A4, Canada'),
    normalizeAddress('4-123 boul. Rene-Levesque O, Montreal QC H2Z1A4')
  );
  assert.equal(normalizeAddress('82 Spring Crescent, St. John’s, Newfoundland and Labrador A1A 1A1'),
    normalizeAddress("82 Spring Cres, St John's NL A1A1A1"));
  assert.equal(normalizeAddress('123 Main Street, Suite 3'), normalizeAddress('123 Main St Ste 3'));
});

test('CSV parser handles multiline quoted cells, BOM and spreadsheet-safe export', () => {
  const row = { directory: 'Yelp', current_name: 'Atelier "A", Inc.', current_phone: '+1 416 555 0100',
    notes: '=SUM(1,2)\r\nnext line' };
  const csv = exportCitations([row]);
  assert.ok(csv.includes("\"'+1"));
  assert.ok(csv.includes('"\'=SUM'));
  const [parsed] = parseCitations('\uFEFF' + csv);
  for (const key of Object.keys(row)) assert.equal(parsed[key], row[key]);
  assert.throws(() => parseCitations('directory,notes\nYelp,"unclosed'), /Unclosed/);
  assert.throws(() => parseCitations('directory,notes\nYelp,"closed"trailing'), /quoting/);
  assert.throws(() => parseCitations('directory,notes\nYelp,a,b'), /field count/);
  assert.throws(() => parseCitations('directory,notes,notes\nYelp,a,b'), /headers/);
});

test('migration upgrades an existing database once and preserves records and local directory edits', t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'jatoba-migration-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const filename = path.join(dir, 'legacy.sqlite');
  const legacy = new Database(filename);
  legacy.exec(`
    CREATE TABLE directories (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE,
      edit_url_template TEXT NOT NULL DEFAULT '', category TEXT NOT NULL DEFAULT 'custom', is_seeded INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE tasks (id INTEGER PRIMARY KEY AUTOINCREMENT, business_id INTEGER NOT NULL,
      directory_id INTEGER NOT NULL, listing_id INTEGER NOT NULL, title TEXT NOT NULL,
      detail TEXT NOT NULL DEFAULT '', deep_link TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'open',
      created_at INTEGER NOT NULL, completed_at INTEGER);
    CREATE TABLE listings (id INTEGER PRIMARY KEY AUTOINCREMENT, business_id INTEGER NOT NULL,
      directory_id INTEGER NOT NULL, current_name TEXT NOT NULL DEFAULT '', current_address TEXT NOT NULL DEFAULT '',
      current_phone TEXT NOT NULL DEFAULT '', listing_url TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '',
      last_checked_at INTEGER, recheck_interval_days INTEGER NOT NULL DEFAULT 30, status TEXT NOT NULL DEFAULT 'unchecked',
      UNIQUE(business_id, directory_id));
    CREATE TABLE businesses (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, address TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '', website TEXT NOT NULL DEFAULT '', hours_json TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL);
    CREATE TABLE sessions (id INTEGER PRIMARY KEY AUTOINCREMENT, token TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL);
    INSERT INTO directories VALUES (20, 'Apple Maps (Business Connect)', 'https://example.test/locally-edited', 'local', 1);
    INSERT INTO businesses (id, name, address, created_at) VALUES (5, 'Legacy business', '15 Main St', 20);
    INSERT INTO listings (id, business_id, directory_id, notes, last_checked_at) VALUES (7, 5, 20, 'legacy notes', 20);
    INSERT INTO tasks (id, business_id, directory_id, listing_id, title, status, created_at, completed_at)
      VALUES (9, 5, 20, 7, 'Legacy task', 'done', 20, 30);
    INSERT INTO sessions (token, created_at) VALUES ('fixture-token', 20);
  `);
  legacy.close();
  let db = openDb(filename);
  assert.deepEqual(db.prepare('SELECT name, category, edit_url_template, catalog_key FROM directories WHERE id = 20').get(), {
    name: 'Apple Business Connect', category: 'local', edit_url_template: 'https://example.test/locally-edited',
    catalog_key: 'Apple Business Connect'
  });
  assert.equal(db.prepare('SELECT address FROM businesses WHERE id = 5').get().address, '15 Main St');
  assert.equal(db.prepare('SELECT notes FROM listings WHERE id = 7').get().notes, 'legacy notes');
  assert.equal(db.prepare('SELECT token FROM sessions').get().token, 'fixture-token');
  assert.deepEqual(db.prepare('SELECT kind, status, completed_at FROM tasks WHERE id = 9').get(),
    { kind: 'audit', status: 'done', completed_at: 30 });
  db.prepare("UPDATE directories SET name = 'My Apple entry' WHERE id = 20").run();
  db.prepare("DELETE FROM directories WHERE name = 'Canpages'").run();
  db.close();
  db = openDb(filename);
  try {
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM schema_migrations').get().n, 1);
    assert.equal(db.prepare("SELECT name FROM directories WHERE catalog_key = 'Apple Business Connect'").get().name,
      'My Apple entry');
    assert.equal(db.prepare("SELECT id FROM directories WHERE name = 'Canpages'").get(), undefined);
  } finally {
    db.close();
  }
});

test('authenticated Phase 1 API supports inventory, bulk corrections, relocation and atomic CSV round trips', async t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'jatoba-api-'));
  const app = createApp({ dbPath: path.join(dir, 'test.sqlite'), adminPassword: 'fixture-password', env: {} });
  const server = app.listen(0, '127.0.0.1');
  t.after(async () => {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    app.locals.db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';
  async function request(route, status = 200, method = 'GET', body) {
    const response = await fetch(origin + '/api/' + route, {
      method, headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const text = await response.text();
    assert.equal(response.status, status, `${method} ${route}: ${text}`);
    if (route === 'login') cookie = response.headers.get('set-cookie').split(';')[0];
    if (response.headers.get('content-type').includes('text/csv')) {
      assert.match(response.headers.get('content-disposition'), /attachment/);
      return text;
    }
    return JSON.parse(text);
  }
  await request('businesses/1/citations.csv', 401);
  await request('businesses/1/tasks/bulk', 401, 'POST', { directory_ids: [1] });
  await request('login', 200, 'POST', { password: 'fixture-password' });
  const inventory = await request('directories');
  assert.deepEqual(inventory.filter(row => row.catalog_key).map(row => row.name).sort(), [
    'Google Business Profile', 'Apple Business Connect', 'Bing Places', 'Yelp', 'Facebook',
    'Yellow Pages Canada', 'Pages Jaunes', 'Canpages', 'Houzz', 'Better Business Bureau',
    'Cylex', 'FindOpen', 'Opendi', 'Canada247', 'CanadianPlanet', 'IndustryOversight',
    'Procore', 'Manta', 'Qdexx', 'MississaugaDirect', 'Chamber of Commerce'
  ].sort());
  const yelp = inventory.find(row => row.name === 'Yelp').id;
  const pages = inventory.find(row => row.name === 'Pages Jaunes').id;
  await request(`directories/${pages}`, 409, 'PUT', { name: 'Yelp' });
  await request(`directories/${pages}`, 400, 'PUT', { edit_url_template: 'file:///tmp/file' });
  assert.equal((await request(`directories/${pages}`, 200, 'PUT', {
    category: 'general', edit_url_template: 'https://example.test/?business={name}'
  })).category, 'general');

  const canonical = { name: 'Atelier de test', address: 'Unit 4, 123 Main Street, Montréal QC H2Z 1A4', phone: '+1 514 555 0100' };
  const business = await request('businesses', 201, 'POST', canonical);
  const base = `businesses/${business.id}`;
  const newAddress = '42 Other Street, Montréal QC H2Z 1A4';
  await request(`${base}/tasks/bulk`, 400, 'POST', { directory_ids: [yelp, 99999] });
  assert.deepEqual(await request(`${base}/tasks`), []);
  assert.deepEqual(await request(`${base}/tasks/bulk`, 201, 'POST', { directory_ids: [yelp, pages, yelp] }), { created: 2 });
  assert.deepEqual(await request(`${base}/tasks/bulk`, 201, 'POST', { directory_ids: [yelp, pages] }), { created: 0 });
  const bulk = (await request(`${base}/tasks`)).find(task => task.directory_id === pages);
  assert.match(bulk.deep_link, /Atelier%20de%20test/);
  await request(`directories/${pages}`, 200, 'PUT', { edit_url_template: 'https://example.test/new' });
  assert.equal((await request(`${base}/tasks`)).find(task => task.id === bulk.id).deep_link, 'https://example.test/new');
  await request(`tasks/${bulk.id}/correction-status`, 400, 'PUT', { status: 'deleted' });
  for (const status of ['in_progress', 'submitted', 'verified']) {
    const task = await request(`tasks/${bulk.id}/correction-status`, 200, 'PUT', { status });
    assert.equal(task.correction_status, status);
    assert.equal(task.status, status === 'verified' ? 'done' : 'open');
  }

  const csv = 'directory,current_name,current_address,current_phone,notes,last_checked_at,recheck_interval_days\r\n' +
    `Yelp,"${canonical.name}","4-123 Main St, Montreal QC H2Z1A4","'${canonical.phone}","One, two\nThree",10000,45\r\n`;
  await request(`${base}/citations/import`, 400, 'POST', { csv: csv + 'Unknown,will,not,partially,write,10,1\n' });
  assert.equal(parseCitations(await request(`${base}/citations.csv`)).length, 0);
  await request(`${base}/citations/import`, 400, 'POST', { csv: csv + csv.split('\r\n')[1] });
  assert.deepEqual(await request(`${base}/citations/import`, 200, 'POST', { csv }), { imported: 1 });
  const [exported] = parseCitations(await request(`${base}/citations.csv`));
  assert.equal(exported.notes, 'One, two\nThree');
  assert.equal(exported.current_phone, canonical.phone);
  assert.equal(exported.last_checked_at, '10000');
  assert.equal(exported.recheck_interval_days, '45');
  assert.equal((await request(`${base}/listings`)).find(row => row.directory_id === yelp).status, 'formatting');
  assert.deepEqual(await request(`${base}/citations/import`, 200, 'POST', {
    csv: await request(`${base}/citations.csv`)
  }), { imported: 1 });

  await request(`${base}/relocations`, 409, 'POST', {
    old_address: 'stale', new_address: newAddress, directory_ids: [yelp]
  });
  await request(`${base}/relocations`, 400, 'POST', {
    old_address: canonical.address, new_address: '4-123 Main St, Montreal QC H2Z1A4', directory_ids: [yelp]
  });
  const move = { old_address: canonical.address, new_address: newAddress, directory_ids: [yelp, pages] };
  assert.equal((await request(`${base}/relocations`, 201, 'POST', move)).created, 2);
  await request(`${base}/relocations`, 409, 'POST', move);
  assert.equal((await request(base)).address, newAddress);
  assert.equal((await request(`${base}/relocations`))[0].old_address, canonical.address);
  const tasks = await request(`${base}/tasks`);
  assert.equal(tasks.filter(task => task.kind === 'relocation').length, 2);
  assert.equal(tasks.filter(task => task.kind === 'audit' && task.status === 'open').length, 1);
  assert.match(tasks.find(task => task.kind === 'relocation').detail, /Previous address:[\s\S]+New address:/);
  await request(`${base}/listings/${yelp}`, 200, 'PUT', { current_address: newAddress });
  const updated = await request(`${base}/tasks`);
  assert.equal(updated.find(task => task.kind === 'audit').status, 'done');
  assert.ok(updated.filter(task => task.kind === 'relocation').every(task => task.correction_status === 'pending'));
  await request(base, 200, 'DELETE');
  assert.equal(app.locals.db.prepare('SELECT COUNT(*) AS n FROM relocations').get().n, 0);
  assert.equal(app.locals.db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n, 0);
});
