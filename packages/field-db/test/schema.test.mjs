import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';
import {fieldContracts} from './contracts.mjs';

test('field schema contracts on embedded PostgreSQL (PGlite)', async t => {
  const db = new PGlite();
  const client = {
    async query(sql, params) {
      if (params !== undefined) return db.query(sql, params);
      const results = await db.exec(sql);
      return results.at(-1) || {rows: []};
    }
  };
  try { await fieldContracts(t, client, 'field_contract_runtime'); }
  finally { await db.close(); }
});
