module.exports = {
  port: parseInt(process.env.PORT || '5050', 10),
  nodeEnv: process.env.NODE_ENV || 'development',
  databaseUrl: process.env.DATABASE_URL || '',
  redisUrl: process.env.REDIS_URL || 'redis://localhost:6379',
  jwtSecret: process.env.JWT_SECRET || '',
  jwtAccessTtl: process.env.JWT_ACCESS_TTL || '15m',
  refreshTtlSeconds: parseInt(process.env.REFRESH_TTL_SECONDS || String(7 * 24 * 3600), 10),
  cookieSecure: process.env.COOKIE_SECURE === 'true' || process.env.NODE_ENV === 'production',
  corsOrigin: process.env.CORS_ORIGIN || 'https://indhms.indiansoftwareservices.com',
  appUrl: process.env.APP_URL || 'https://indhms.indiansoftwareservices.com',
  mfaEncryptionKey: process.env.MFA_ENCRYPTION_KEY || '',
  billing: {
    apiUrl: process.env.BILLING_API_URL || 'https://billing.indiansoftwareservices.com',
    embedUrl: process.env.BILLING_EMBED_URL || 'https://billing.indiansoftwareservices.com',
    ssoSecret: process.env.BILLING_SSO_SECRET || '',
    encryptionKey:
      process.env.BILLING_LINK_ENCRYPTION_KEY ||
      process.env.MFA_ENCRYPTION_KEY ||
      process.env.JWT_SECRET ||
      '',
  },
  seedSuperadminEmail: process.env.SEED_SUPERADMIN_EMAIL || '',
  seedSuperadminPassword: process.env.SEED_SUPERADMIN_PASSWORD || '',
  seedDemoUsers: process.env.SEED_DEMO_USERS === 'true',
  mfaEnforceAdmins: process.env.MFA_ENFORCE_ADMINS !== 'false',
  google: {
    clientId: process.env.GOOGLE_CLIENT_ID || '',
    clientSecret: process.env.GOOGLE_CLIENT_SECRET || '',
  },
  azure: {
    tenantId: process.env.AZURE_AD_TENANT_ID || 'common',
    clientId: process.env.AZURE_AD_CLIENT_ID || '',
    clientSecret: process.env.AZURE_AD_CLIENT_SECRET || '',
  },
  oidcRedirectUri:
    process.env.OIDC_REDIRECT_URI ||
    'https://indhms.indiansoftwareservices.com/api/auth/oidc/callback',
  gemini: {
    apiKey: process.env.GEMINI_API_KEY || '',
    model: process.env.GEMINI_MODEL || 'gemini-flash-latest',
  },
  store: {
    allowNegative: process.env.STORE_ALLOW_NEGATIVE === 'true',
  },
};

function assertProductionSecrets() {
  if (module.exports.nodeEnv !== 'production') return;
  const missing = [];
  if (!module.exports.databaseUrl) missing.push('DATABASE_URL');
  if (!module.exports.jwtSecret || module.exports.jwtSecret.length < 32) {
    missing.push('JWT_SECRET (>=32 chars)');
  }
  if (!module.exports.mfaEncryptionKey || module.exports.mfaEncryptionKey.length < 32) {
    missing.push('MFA_ENCRYPTION_KEY (>=32 chars)');
  }
  if (missing.length) {
    throw new Error(`Production secrets missing or too weak: ${missing.join(', ')}`);
  }
}

module.exports.assertProductionSecrets = assertProductionSecrets;
