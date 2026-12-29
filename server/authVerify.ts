import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AuthIdentity } from './mpTypes.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const FIREBASE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

interface CertCache {
  certs: Record<string, string>;
  expiresAtMs: number;
}

let certCache: CertCache | null = null;
let cachedProjectId: string | null = null;

function readProjectId(): string {
  if (cachedProjectId) return cachedProjectId;
  const envProjectId = process.env.FIREBASE_PROJECT_ID?.trim();
  if (envProjectId) {
    cachedProjectId = envProjectId;
    return envProjectId;
  }
  const configPath = path.resolve(__dirname, '../firebase-applet-config.json');
  const raw = JSON.parse(fs.readFileSync(configPath, 'utf8')) as { projectId?: string };
  if (!raw.projectId) {
    throw new Error('Firebase projectId is missing from firebase-applet-config.json');
  }
  cachedProjectId = raw.projectId;
  return raw.projectId;
}

async function fetchGooglePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && certCache && now < certCache.expiresAtMs) {
    return certCache.certs;
  }

  const response = await fetch(FIREBASE_CERTS_URL);
  if (!response.ok) {
    throw new Error(`Failed to fetch Firebase public certificates (${response.status})`);
  }

  const cacheControl = response.headers.get('cache-control') ?? '';
  const maxAgeMatch = /max-age=(\d+)/i.exec(cacheControl);
  const ttlMs = maxAgeMatch ? Number(maxAgeMatch[1]) * 1000 : 3600_000;
  const certs = (await response.json()) as Record<string, string>;

  certCache = {
    certs,
    expiresAtMs: now + Math.max(60_000, ttlMs - 30_000),
  };
  return certs;
}

function decodeBase64UrlJson<T>(segment: string): T {
  const padded = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const raw = Buffer.from(padded + '='.repeat(padLen), 'base64').toString('utf8');
  return JSON.parse(raw) as T;
}

export interface VerifyTokenResult {
  identity: AuthIdentity;
}

/**
 * Verifies a Firebase Auth ID Token (RS256) strictly using Google's public
 * securetoken X.509 certificates. Requires zero IAM roles and works on every
 * Firebase project (including Starter Tier).
 */
export async function verifyFirebaseIdToken(token: string): Promise<AuthIdentity | null> {
  if (!token || typeof token !== 'string') return null;
  const trimmed = token.trim();
  const parts = trimmed.split('.');
  if (parts.length !== 3) return null;

  const [headerB64, payloadB64, signatureB64] = parts;
  let header: { alg?: string; kid?: string };
  let payload: {
    aud?: string;
    iss?: string;
    sub?: string;
    user_id?: string;
    exp?: number;
    iat?: number;
    auth_time?: number;
    name?: string;
  };

  try {
    header = decodeBase64UrlJson(headerB64);
    payload = decodeBase64UrlJson(payloadB64);
  } catch {
    return null;
  }

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    return null;
  }

  const projectId = readProjectId();
  const expectedIssuer = `https://securetoken.google.com/${projectId}`;
  const nowSec = Math.floor(Date.now() / 1000);

  if (payload.aud !== projectId) return null;
  if (payload.iss !== expectedIssuer) return null;
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec - 30) return null;
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) return null;
  const uid = typeof payload.sub === 'string' ? payload.sub.trim() : '';
  if (!uid || uid.length > 128 || !/^[a-zA-Z0-9_\-]+$/.test(uid)) return null;

  let certs: Record<string, string>;
  try {
    certs = await fetchGooglePublicCerts(false);
    if (!certs[header.kid]) {
      certs = await fetchGooglePublicCerts(true);
    }
  } catch {
    return null;
  }

  const pem = certs[header.kid];
  if (!pem) return null;

  const signedContent = `${headerB64}.${payloadB64}`;
  const sigPadded = signatureB64.replace(/-/g, '+').replace(/_/g, '/');
  const sigPadLen = (4 - (sigPadded.length % 4)) % 4;
  const signature = Buffer.from(sigPadded + '='.repeat(sigPadLen), 'base64');

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(signedContent);
  verifier.end();

  let valid = false;
  try {
    valid = verifier.verify(pem, signature);
  } catch {
    return null;
  }
  if (!valid) return null;

  return {
    uid,
    displayName: typeof payload.name === 'string' ? payload.name.trim().slice(0, 48) : undefined,
  };
}
