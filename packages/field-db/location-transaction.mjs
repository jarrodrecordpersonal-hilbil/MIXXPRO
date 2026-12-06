const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** locationId must come from verified server-side authority, never request input alone. */
export async function withLocation(pool, locationId, operation) {
  if (typeof locationId !== 'string' || !uuid.test(locationId)) throw new TypeError('A canonical location UUID is required.');
  const client = await pool.connect();
  let transactionStarted = false;
  let releaseError;
  try {
    await client.query('BEGIN');
    transactionStarted = true;
    await client.query("SELECT set_config('mixx.location_id', $1, true)", [locationId]);
    const result = await operation(client);
    const commit = await client.query('COMMIT');
    transactionStarted = false;
    if (commit.command === 'ROLLBACK') throw new Error('Field transaction was aborted and did not commit.');
    return result;
  } catch (error) {
    if (transactionStarted) {
      try { await client.query('ROLLBACK'); }
      catch (rollbackError) { releaseError = rollbackError; }
    } else { releaseError = error; }
    throw error;
  } finally {
    // A failed rollback must never return a possibly contaminated connection.
    client.release(releaseError);
  }
}
