const { Issuer, generators } = require('openid-client');
const config = require('../config');
const { setOidcState, getOidcState } = require('../redis');
const { randomToken } = require('../utils/crypto');

let googleClient;
let azureClient;

async function getGoogleClient() {
  if (!config.google.clientId || !config.google.clientSecret) return null;
  if (googleClient) return googleClient;
  const issuer = await Issuer.discover('https://accounts.google.com');
  googleClient = new issuer.Client({
    client_id: config.google.clientId,
    client_secret: config.google.clientSecret,
    redirect_uris: [config.oidcRedirectUri],
    response_types: ['code'],
  });
  return googleClient;
}

async function getAzureClient() {
  if (!config.azure.clientId || !config.azure.clientSecret) return null;
  if (azureClient) return azureClient;
  const issuer = await Issuer.discover(
    `https://login.microsoftonline.com/${config.azure.tenantId}/v2.0`
  );
  azureClient = new issuer.Client({
    client_id: config.azure.clientId,
    client_secret: config.azure.clientSecret,
    redirect_uris: [config.oidcRedirectUri],
    response_types: ['code'],
  });
  return azureClient;
}

async function startOidc(provider) {
  let client;
  if (provider === 'google') client = await getGoogleClient();
  else if (provider === 'microsoft' || provider === 'azure') client = await getAzureClient();
  else {
    const err = new Error('Unsupported OIDC provider');
    err.status = 400;
    throw err;
  }
  if (!client) {
    const err = new Error(`${provider} SSO is not configured`);
    err.status = 503;
    throw err;
  }

  const state = randomToken(16);
  const nonce = generators.nonce();
  const codeVerifier = generators.codeVerifier();
  const codeChallenge = generators.codeChallenge(codeVerifier);
  await setOidcState(state, { provider, nonce, codeVerifier });

  const url = client.authorizationUrl({
    scope: 'openid email profile',
    state,
    nonce,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
  });
  return url;
}

async function handleOidcCallback(params) {
  const stateData = await getOidcState(params.state);
  if (!stateData) {
    const err = new Error('Invalid OIDC state');
    err.status = 400;
    throw err;
  }
  let client;
  if (stateData.provider === 'google') client = await getGoogleClient();
  else client = await getAzureClient();

  const tokenSet = await client.callback(config.oidcRedirectUri, params, {
    state: params.state,
    nonce: stateData.nonce,
    code_verifier: stateData.codeVerifier,
  });
  const claims = tokenSet.claims();
  const email = claims.email || claims.preferred_username;
  if (!email) {
    const err = new Error('SSO account has no email');
    err.status = 400;
    throw err;
  }
  return {
    email: String(email).toLowerCase(),
    fullName: claims.name || email,
    provider: stateData.provider,
    sub: claims.sub,
  };
}

function ssoConfigured() {
  return {
    google: !!(config.google.clientId && config.google.clientSecret),
    microsoft: !!(config.azure.clientId && config.azure.clientSecret),
  };
}

module.exports = { startOidc, handleOidcCallback, ssoConfigured };
