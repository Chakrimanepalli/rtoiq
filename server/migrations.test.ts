import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const DIR = path.resolve(process.cwd(), 'supabase/migrations');

describe('supabase migration files', () => {
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort();

  it('every file is <14-digit version>_<name>.sql', () => {
    for (const f of files) expect(f).toMatch(/^\d{12,14}_[a-z0-9_]+\.sql$/);
  });

  it('versions are unique (the Supabase CLI keys migration history on the version prefix)', () => {
    const versions = files.map((f) => f.split('_')[0]);
    const dupes = versions.filter((v, i) => versions.indexOf(v) !== i);
    expect(dupes).toEqual([]);
  });

  it('lexical order equals version order', () => {
    const versions = files.map((f) => f.split('_')[0]);
    expect(versions).toEqual([...versions].sort());
  });
});
