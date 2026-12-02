const CANADIAN_DIRECTORIES = [
  ['Google Business Profile'], ['Apple Business Connect', 'Apple Maps (Business Connect)'],
  ['Bing Places'], ['Yelp'], ['Facebook'], ['Yellow Pages Canada'], ['Pages Jaunes'],
  ['Canpages'], ['Houzz'], ['Better Business Bureau'], ['Cylex'], ['FindOpen'],
  ['Opendi'], ['Canada247'], ['CanadianPlanet'], ['IndustryOversight'], ['Procore'],
  ['Manta'], ['Qdexx'], ['MississaugaDirect'], ['Chamber of Commerce']
];

function migrate(db, legacyDirectories) {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY)');
  db.transaction(() => {
    if (db.prepare('SELECT 1 FROM schema_migrations WHERE version = 1').get()) return;
    db.exec(`
      ALTER TABLE directories ADD COLUMN catalog_key TEXT;
      CREATE UNIQUE INDEX idx_directories_catalog ON directories(catalog_key);
      CREATE TABLE relocations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        old_address TEXT NOT NULL,
        new_address TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX idx_relocations_business ON relocations(business_id, id);
      ALTER TABLE tasks ADD COLUMN relocation_id INTEGER REFERENCES relocations(id) ON DELETE CASCADE;
      ALTER TABLE tasks ADD COLUMN kind TEXT NOT NULL DEFAULT 'audit';
      ALTER TABLE tasks ADD COLUMN correction_status TEXT;
      CREATE UNIQUE INDEX idx_tasks_bulk ON tasks(business_id, directory_id)
        WHERE kind = 'bulk' AND status = 'open';
      CREATE UNIQUE INDEX idx_tasks_relocation ON tasks(relocation_id, directory_id)
        WHERE kind = 'relocation';
    `);
    const seed = db.prepare(`
      INSERT INTO directories (name, edit_url_template, category, is_seeded)
      VALUES (?, ?, ?, 1) ON CONFLICT(name) DO NOTHING
    `);
    // Existing databases already have inventory. Preserve locally edited and removed rows.
    if (db.prepare('SELECT COUNT(*) AS count FROM directories').get().count === 0) {
      for (const d of legacyDirectories) seed.run(d.name, d.edit_url_template, d.category);
    }
    const lookup = db.prepare('SELECT * FROM directories WHERE name = ? COLLATE NOCASE ORDER BY id LIMIT 1');
    const tag = db.prepare('UPDATE directories SET catalog_key = ? WHERE id = ?');
    for (const [name, legacyName] of CANADIAN_DIRECTORIES) {
      const row = lookup.get(name) || (legacyName ? lookup.get(legacyName) : null);
      if (row) {
        if (row.is_seeded && row.name === legacyName) {
          db.prepare('UPDATE directories SET name = ? WHERE id = ?').run(name, row.id);
        }
        tag.run(name, row.id);
      } else {
        seed.run(name, '', 'canada');
        tag.run(name, lookup.get(name).id);
      }
    }
    db.prepare('INSERT INTO schema_migrations VALUES (1)').run();
  }).immediate();
}

module.exports = { migrate, CANADIAN_DIRECTORIES };
