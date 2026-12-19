// The hot radio paths normally use an already initialized D1 database.
// Repair only known missing schema, not arbitrary errors. Each request owns
// its own database calls; no isolate-global promises, credentials or state.
export async function readWithSchemaRepair(read, repair, missing) {
  try { return await read(); }
  catch (error) {
    if (!missing.test(String(error?.message || error))) throw error;
    await repair();
    return read();
  }
}

export async function readListenerStatus(env) {
  const read = () => env.DB.prepare("SELECT has_listeners FROM radio_listener_status WHERE id = 1").first();
  const row = await readWithSchemaRepair(read, () => env.DB.prepare("CREATE TABLE IF NOT EXISTS radio_listener_status (id INTEGER PRIMARY KEY CHECK(id = 1), has_listeners INTEGER NOT NULL DEFAULT 1)").run(), /no such table:\s*radio_listener_status\b/i);
  if (row) return row;
  await env.DB.prepare("INSERT OR IGNORE INTO radio_listener_status (id, has_listeners) VALUES (1, 1)").run();
  return read();
}

export async function updateListenerStatus(env, previous, count) {
  const next = count > 0 ? 1 : 0;
  if (Number(previous?.has_listeners ?? 1) === next) return;
  await env.DB.prepare("UPDATE radio_listener_status SET has_listeners = ? WHERE id = 1 AND has_listeners <> ?").bind(next, next).run();
}

export async function readRadioWallet(env, hash) {
  const read = () => env.DB.prepare("SELECT balance, hard_balance FROM clue_skip_balances WHERE token_hash = ?").bind(hash).first();
  return readWithSchemaRepair(read, async () => {
    await env.DB.prepare("CREATE TABLE IF NOT EXISTS clue_skip_balances (token_hash TEXT PRIMARY KEY, balance INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL)").run();
    try { await env.DB.prepare("ALTER TABLE clue_skip_balances ADD COLUMN hard_balance INTEGER NOT NULL DEFAULT 0").run(); }
    catch (error) { if (!/duplicate column name/i.test(String(error?.message || error))) throw error; }
  }, /no such table:\s*clue_skip_balances\b|no such column:\s*hard_balance\b/i);
}
