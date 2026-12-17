const DEFAULT_PG_URL = process.env.DATABASE_URL || process.env.POSTGRES_URL || process.env.POSTGRESQL_URL || "postgresql://neondb_owner:npg_lSCsHBtQfJ25@ep-cool-block-bc0xpu8w.c-16.us-east-1.aws.neon.tech/Teddytech?sslmode=require&channel_binding=require";

let pool = null;
let isConnected = false;
const memoryStore = new Map();

function tryRequire(name) {
  try {
    return require(name);
  } catch (_) {
    return null;
  }
}

async function connectDatabase() {
  const uri = (DEFAULT_PG_URL || '').trim();
  const pgMod = tryRequire('pg');

  if (uri && (uri.startsWith('postgres://') || uri.startsWith('postgresql://')) && pgMod && pgMod.Pool) {
    try {
      pool = new pgMod.Pool({
        connectionString: uri,
        ssl: { rejectUnauthorized: false },
        connectionTimeoutMillis: 10000,
      });

      const client = await pool.connect();
      await client.query(`
        CREATE TABLE IF NOT EXISTS bot_kv_store (
          k TEXT PRIMARY KEY,
          v TEXT NOT NULL,
          updated_at TIMESTAMPTZ DEFAULT NOW()
        );
      `);
      client.release();

      isConnected = true;
      console.log('[DB] Connected to PostgreSQL (Neon) successfully.');
      return { driver: 'postgresql', connected: true, pool, store: memoryStore };
    } catch (err) {
      console.error('[DB] PostgreSQL connection failed:', err.message);
      console.log('[DB] Using memory fallback so bot stays alive.');
      return { driver: 'memory', connected: false, pool: null, store: memoryStore };
    }
  }

  console.log('[DB] Using memory store.');
  return { driver: 'memory', connected: false, pool: null, store: memoryStore };
}

module.exports = {
  connectDatabase,
  getPool: () => pool,
  memoryStore,
  isConnected: () => isConnected,
};
