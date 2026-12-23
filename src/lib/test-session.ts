import crypto from 'node:crypto';
import type { Designation } from '../shared/rbac.ts';

const TEST_SESSION_SECRET =
  process.env.TEST_SESSION_SECRET || crypto.randomBytes(32).toString('hex');

const TOKEN_PREFIX = 'nc_test.';
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

interface TestTokenPayload {
  uid: string;
  email: string;
  designation: Designation;
  exp: number;
}

export function isTestToken(token: string): boolean {
  return token.startsWith(TOKEN_PREFIX);
}

export function signTestToken(payload: Omit<TestTokenPayload, 'exp'>): string {
  const fullPayload: TestTokenPayload = {
    ...payload,
    exp: Date.now() + TOKEN_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload), 'utf8').toString('base64url');
  const signature = crypto
    .createHmac('sha256', TEST_SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  return `${TOKEN_PREFIX}${encoded}.${signature}`;
}

export function verifyTestToken(token: string): TestTokenPayload | null {
  if (!isTestToken(token)) return null;
  const raw = token.slice(TOKEN_PREFIX.length);
  const parts = raw.split('.');
  if (parts.length !== 2) return null;

  const [encoded, signature] = parts;
  if (!encoded || !signature) return null;

  const expectedSig = crypto
    .createHmac('sha256', TEST_SESSION_SECRET)
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(signature, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as TestTokenPayload;
    if (!parsed.uid || !parsed.email || !parsed.designation || typeof parsed.exp !== 'number') {
      return null;
    }
    if (Date.now() > parsed.exp) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}
