import test from 'node:test';
import assert from 'node:assert/strict';
import {withLocation} from '../location-transaction.mjs';

test('a failed rollback evicts the connection rather than returning contaminated scope', async () => {
  const operationError = new Error('operation failed');
  const rollbackError = new Error('connection lost');
  let released;
  const pool = {connect: async () => ({
    query: async sql => { if (sql === 'ROLLBACK') throw rollbackError; return {rows: []}; },
    release: error => { released = error; }
  })};
  await assert.rejects(() => withLocation(pool, '00000000-0000-0000-0000-000000000001', () => { throw operationError; }), error => error === operationError);
  assert.equal(released, rollbackError);
});

test('a callback cannot report success after swallowing a PostgreSQL transaction error', async () => {
  const pool = {connect: async () => ({
    query: async sql => ({command: sql === 'COMMIT' ? 'ROLLBACK' : sql, rows: []}),
    release() {}
  })};
  await assert.rejects(() => withLocation(pool, '00000000-0000-0000-0000-000000000001', () => 'reported success'), /did not commit/);
});
