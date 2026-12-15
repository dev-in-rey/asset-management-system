import 'server-only';
import { ConfidentialClientApplication } from '@azure/msal-node';
import { createHash, randomBytes } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify, SignJWT } from 'jose';
import { cookies } from 'next/headers';
import { z } from 'zod';

const scopes = ['openid', 'profile', 'email'];
const sessionCookie = 'itams-entra-session';
const flowCookie = 'itams-entra-flow';
const issuer = 'urn:itams:local-session';
const clients = new Map<string, ConfidentialClientApplication>();
const keySets = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

function required(env: string) {
  const value = process.env[env];
  if (!value) throw new Error(`Missing ${env}`);
  return value;
}

const tenant = () => z.uuid().parse(required('ENTRA_TENANT_ID')).toLowerCase();
const authority = () => `https://login.microsoftonline.com/${tenant()}`;
const origin = () => new URL(process.env.ITAMS_APP_ORIGIN ?? 'http://localhost:3000').origin;
const callback = () => `${origin()}/auth/confirm`;
const randomToken = () => randomBytes(32).toString('base64url');

export function confidentialClient(prefix: 'ENTRA_WEB' | 'SPO_CORE' | 'SPO_FINANCE') {
  let client = clients.get(prefix);
  if (!client) {
    client = new ConfidentialClientApplication({ auth: {
      clientId: z.uuid().parse(required(`${prefix}_CLIENT_ID`)),
      authority: authority(),
      clientCertificate: {
        thumbprintSha256: required(`${prefix}_CERT_THUMBPRINT`),
        privateKey: required(`${prefix}_PRIVATE_KEY`).replaceAll('\\n', '\n'),
      },
    } });
    clients.set(prefix, client);
  }
  return client;
}

function sessionKey() {
  const value = required('ITAMS_SESSION_KEY');
  if (!/^[A-Za-z0-9_-]{43,}$/.test(value)) throw new Error('ITAMS_SESSION_KEY must be a base64url-encoded random key of at least 32 bytes');
  return Buffer.from(value, 'base64url');
}

function cookieOptions(maxAge: number) {
  return { httpOnly: true, sameSite: 'lax' as const, secure: origin().startsWith('https:'), path: '/', maxAge };
}

function sign(payload: Record<string, unknown>, purpose: string, ttl: number) {
  return new SignJWT(payload).setProtectedHeader({ alg: 'HS256' }).setIssuer(issuer)
    .setAudience(purpose).setIssuedAt().setExpirationTime(Math.floor(Date.now() / 1000) + ttl).sign(sessionKey());
}

function verifyLocal(value: string, purpose: string) {
  return jwtVerify(value, sessionKey(), { algorithms: ['HS256'], issuer, audience: purpose });
}

export async function beginEntraSignIn() {
  const verifier = randomToken();
  const nonce = randomToken();
  const state = randomToken();
  const url = await confidentialClient('ENTRA_WEB').getAuthCodeUrl({
    scopes, redirectUri: callback(), state, nonce,
    codeChallenge: createHash('sha256').update(verifier).digest('base64url'), codeChallengeMethod: 'S256',
  });
  const jar = await cookies();
  jar.set(flowCookie, await sign({ verifier, nonce, state }, 'oidc-flow', 600), cookieOptions(600));
  return url;
}

export async function completeEntraSignIn(code: string, state: string) {
  const jar = await cookies();
  const flow = jar.get(flowCookie)?.value;
  jar.delete(flowCookie);
  if (!flow || !code || !state) throw new Error('Missing Entra sign-in flow');
  const { payload } = await verifyLocal(flow, 'oidc-flow');
  const expected = z.object({ state: z.string(), nonce: z.string(), verifier: z.string() }).parse(payload);
  if (expected.state !== state) throw new Error('Invalid Entra sign-in state');
  const token = await confidentialClient('ENTRA_WEB').acquireTokenByCode({
    code, scopes, redirectUri: callback(), codeVerifier: expected.verifier,
  });
  const tenantId = tenant();
  let keys = keySets.get(tenantId);
  if (!keys) {
    keys = createRemoteJWKSet(new URL(`${authority()}/discovery/v2.0/keys`));
    keySets.set(tenantId, keys);
  }
  const { payload: claims } = await jwtVerify(token.idToken, keys, {
    issuer: `${authority()}/v2.0`, audience: required('ENTRA_WEB_CLIENT_ID'), algorithms: ['RS256'],
    requiredClaims: ['exp', 'iat', 'tid', 'oid', 'nonce'],
  });
  if (claims.tid !== tenantId || claims.nonce !== expected.nonce) throw new Error('Invalid Entra token claims');
  const subject = z.uuid().parse(claims.oid).toLowerCase();
  const ttl = Math.min(900, Number(claims.exp) - Math.floor(Date.now() / 1000));
  if (ttl <= 0) throw new Error('The Entra ID token expired');
  jar.set(sessionCookie, await sign({ sub: subject, tid: tenantId }, 'session', ttl), cookieOptions(ttl));
}

export async function entraSession() {
  const value = (await cookies()).get(sessionCookie)?.value;
  if (!value) return null;
  try {
    const { payload } = await verifyLocal(value, 'session');
    if (payload.tid !== tenant()) return null;
    return { subject: z.uuid().parse(payload.sub), tenant: tenant() };
  } catch {
    return null;
  }
}

export async function clearEntraSession() {
  const jar = await cookies();
  jar.delete(sessionCookie);
  jar.delete(flowCookie);
}
