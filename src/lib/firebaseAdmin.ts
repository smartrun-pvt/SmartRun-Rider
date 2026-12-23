import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { initializeApp, getApps, cert, type App, type ServiceAccount } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import { ConfigError, getServerEnv } from './env';

const FIREBASE_APP_NAME = 'smartrun-rider-auth';
const FIREBASE_APP_PROJECT_ONLY_NAME = 'smartrun-rider-auth-project';

function readAppletProjectId(): string | null {
  try {
    const __filename = fileURLToPath(import.meta.url);
    const __dirname = path.dirname(__filename);
    const configPath = path.resolve(__dirname, '../../firebase-applet-config.json');
    if (!fs.existsSync(configPath)) return null;
    const raw = fs.readFileSync(configPath, 'utf8');
    const parsed = JSON.parse(raw) as { projectId?: string };
    const pid = parsed.projectId?.trim();
    if (!pid || pid === 'remixed-project-id') return null;
    return pid;
  } catch {
    return null;
  }
}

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

export function getFirebaseAdminApp(): { app: App; hasServiceAccount: boolean } {
  const { firebaseServiceAccount } = getServerEnv();

  if (firebaseServiceAccount) {
    const existing = getApps().find((a) => a.name === FIREBASE_APP_NAME);
    if (existing) return { app: existing, hasServiceAccount: true };

    const serviceAccount = parseServiceAccount(firebaseServiceAccount);
    const app = initializeApp(
      {
        credential: cert(serviceAccount),
      },
      FIREBASE_APP_NAME
    );
    return { app, hasServiceAccount: true };
  }

  // No IAM / service account required for verifying ID token signatures via Google public certs
  const projectId = readAppletProjectId();
  if (!projectId) {
    throw new ConfigError(
      'Missing required server environment configuration: FIREBASE_SERVICE_ACCOUNT or firebase-applet-config.json'
    );
  }

  const existing = getApps().find((a) => a.name === FIREBASE_APP_PROJECT_ONLY_NAME);
  if (existing) return { app: existing, hasServiceAccount: false };

  const app = initializeApp({ projectId }, FIREBASE_APP_PROJECT_ONLY_NAME);
  return { app, hasServiceAccount: false };
}

/**
 * Verifies a Firebase Phone Auth ID token.
 * Checks token revocation when a service account is configured; otherwise verifies signature & claims using projectId.
 */
export async function verifyFirebaseIdToken(idToken: string): Promise<DecodedIdToken> {
  const { app, hasServiceAccount } = getFirebaseAdminApp();
  return getAuth(app).verifyIdToken(idToken, hasServiceAccount);
}
