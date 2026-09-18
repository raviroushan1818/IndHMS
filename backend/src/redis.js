const { createClient } = require('redis');
const config = require('./config');

let client;

async function getRedis() {
  if (client && client.isOpen) return client;
  client = createClient({ url: config.redisUrl });
  client.on('error', (err) => console.error('Redis error:', err.message));
  await client.connect();
  return client;
}

async function setSession(sessionId, payload, ttlSeconds = config.refreshTtlSeconds) {
  const redis = await getRedis();
  await redis.set(`sess:${sessionId}`, JSON.stringify(payload), { EX: ttlSeconds });
}

async function getSession(sessionId) {
  const redis = await getRedis();
  const raw = await redis.get(`sess:${sessionId}`);
  return raw ? JSON.parse(raw) : null;
}

async function deleteSession(sessionId) {
  const redis = await getRedis();
  await redis.del(`sess:${sessionId}`);
}

async function listUserSessions(userId) {
  const redis = await getRedis();
  const keys = await redis.keys(`sess:*`);
  const sessions = [];
  for (const key of keys) {
    const raw = await redis.get(key);
    if (!raw) continue;
    const data = JSON.parse(raw);
    if (data.userId === userId) {
      sessions.push({ id: key.replace('sess:', ''), ...data });
    }
  }
  return sessions;
}

async function incrLoginFail(email) {
  const redis = await getRedis();
  const key = `login_fail:${email.toLowerCase()}`;
  const n = await redis.incr(key);
  if (n === 1) await redis.expire(key, 900);
  return n;
}

async function clearLoginFail(email) {
  const redis = await getRedis();
  await redis.del(`login_fail:${email.toLowerCase()}`);
}

async function getLoginFail(email) {
  const redis = await getRedis();
  const n = await redis.get(`login_fail:${email.toLowerCase()}`);
  return parseInt(n || '0', 10);
}

async function setOidcState(state, payload, ttl = 600) {
  const redis = await getRedis();
  await redis.set(`oidc:${state}`, JSON.stringify(payload), { EX: ttl });
}

async function getOidcState(state) {
  const redis = await getRedis();
  const raw = await redis.get(`oidc:${state}`);
  if (raw) await redis.del(`oidc:${state}`);
  return raw ? JSON.parse(raw) : null;
}

module.exports = {
  getRedis,
  setSession,
  getSession,
  deleteSession,
  listUserSessions,
  incrLoginFail,
  clearLoginFail,
  getLoginFail,
  setOidcState,
  getOidcState,
};
