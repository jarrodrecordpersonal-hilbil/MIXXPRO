import test from 'node:test';
import assert from 'node:assert/strict';
import {playerRoutes} from '../apps/server/routes/player.mjs';

async function sample(draws, occupied = []) {
  const seen = [];
  let count = 0;
  const original = crypto.getRandomValues;
  crypto.getRandomValues = array => {
    assert.ok(array instanceof Uint32Array);
    assert.equal(array.length, 1);
    assert.ok(count < draws.length, 'unexpected random draw');
    array[0] = draws[count++];
    return array;
  };
  try {
    const result = await playerRoutes({
      method: 'POST', path: '/api/player/pair', ip: '127.0.0.1',
      db: {
        get(_sql, code) { seen.push(code); return occupied.includes(code) ? {id: 'existing'} : undefined; },
        run() {}
      },
      rateLimit() {}, id: () => 'id', token: () => 'token', hash: value => value,
      now: () => 0, config: {APP_ORIGIN: 'http://localhost'}, qrSvg: () => '<svg/>',
      json: (_res, status, body) => ({status, body})
    });
    return {result, count, seen};
  } finally {
    crypto.getRandomValues = original;
  }
}

test('rejects the incomplete tail before generating a padded code', async () => {
  const {result, count, seen} = await sample([4294967295, 4294000000, 1]);
  assert.equal(count, 3);
  assert.equal(result.status, 201);
  assert.equal(result.body.code, '000001');
  assert.deepEqual(seen, ['000001']);
});

test('accepts both ends of the valid range', async () => {
  assert.equal((await sample([0])).result.body.code, '000000');
  const upper = await sample([4293999999]);
  assert.equal(upper.count, 1);
  assert.equal(upper.result.body.code, '999999');
});

test('retries an occupied code, including rejection on the next draw', async () => {
  const {result, count, seen} = await sample([7, 4294000000, 8], ['000007']);
  assert.equal(count, 3);
  assert.deepEqual(seen, ['000007', '000008']);
  assert.equal(result.body.code, '000008');
});
