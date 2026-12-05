import { initializeApp, getApps, cert, type App, type ServiceAccount } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import { ConfigError, requireFirebaseServiceAccount } from './env';

const FIREBASE_APP_NAME = 'smartrun-rider-auth';

function parseServiceAccount(raw: string): ServiceAccount {
  const trimmed = raw.trim();
  let jsonStr = trimmed;

  // Support both raw JSON string and base64-encoded JSON secret from Cloud Run Secret Manager
  if (!trimmed.startsWith('{')) {
    try {
      jsonStr = Buffer.from(trimmed, 'base64').toString('utf8').trim();
    } catch {
      throw new ConfigError('FIREBASE_SERVICE_ACCOUNT is neither valid JSON nor valid base64 JSON');
    }
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(jsonStr) as Record<string, unknown>;
  } catch {
    throw new ConfigError('FIREBASE_SERVICE_ACCOUNT could not be parsed as JSON');
  }

  const projectId = (parsed.project_id || parsed.projectId) as string | undefined;
  const clientEmail = (parsed.client_email || parsed.clientEmail) as string | undefined;
  const privateKeyRaw = (parsed.private_key || parsed.privateKey) as string | undefined;

  if (!projectId || !clientEmail || !privateKeyRaw) {
    throw new ConfigError('FIREBASE_SERVICE_ACCOUNT is missing project_id, client_email, or private_key');
  }

  return {
    projectId,
    clientEmail,
    privateKey: privateKeyRaw.replace(/\\n/g, '\n'),
  };
}

function getFirebaseAdminApp(): App {
  const existing = getApps().find((a) => a.name === FIREBASE_APP_NAME);
  if (existing) return existing;

  const raw = requireFirebaseServiceAccount();
  const serviceAccount = parseServiceAccount(raw);

  return initializeApp(
    {
      credential: cert(serviceAccount),
    },
    FIREBASE_APP_NAME
  );
}

/**
 * Verifies a Firebase Phone Auth ID token and checks for token revocation.
 */
export async function verifyFirebaseIdToken(idToken: string): Promise<DecodedIdToken> {
  const app = getFirebaseAdminApp();
  return getAuth(app).verifyIdToken(idToken, true);
}
