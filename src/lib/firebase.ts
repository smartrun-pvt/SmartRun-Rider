import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  RecaptchaVerifier,
  type User,
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDoc,
  getDocFromServer,
  setDoc,
  updateDoc,
  serverTimestamp,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  buildPhoneAuthErrorResolution,
  extractAuthErrorCode,
  formatBaseFirebaseAuthError,
  type PhoneAuthErrorResolution,
  type RecaptchaMode,
} from './phoneAuthHelpers';

export type { PhoneAuthErrorResolution, RecaptchaMode };

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);

export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

export interface FirestoreRiderProfile {
  uid: string;
  phone: string;
  name: string;
  kycStatus: 'pending' | 'submitted' | 'verified' | 'rejected';
}

const VALID_ID_RE = /^[a-zA-Z0-9_-]+$/;
const E164_PHONE_RE = /^\+[1-9][0-9]{7,14}$/;

export function formatIndianPhoneE164(tenDigits: string): string {
  const cleaned = tenDigits.replace(/\D/g, '').slice(-10);
  return `+91${cleaned}`;
}

export function formatDisplayPhone(rawPhone: string): string {
  const digits = rawPhone.replace(/\D/g, '');
  const tenDigits = digits.slice(-10);
  if (tenDigits.length === 10) {
    return `+91 ${tenDigits.slice(0, 5)} ${tenDigits.slice(5)}`;
  }
  return rawPhone;
}

export async function getRiderProfileFromFirestore(
  uid: string
): Promise<FirestoreRiderProfile | null> {
  if (!uid || !VALID_ID_RE.test(uid)) return null;
  const path = `riders/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'riders', uid));
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      uid: String(data.uid || uid),
      phone: String(data.phone || ''),
      name: String(data.name || 'Smartrun Partner'),
      kycStatus: (data.kycStatus as FirestoreRiderProfile['kycStatus']) || 'pending',
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function syncRiderProfileToFirestore(
  user: User,
  nameOverride?: string
): Promise<FirestoreRiderProfile> {
  const uid = user.uid;
  const phone = (user.phoneNumber || '').trim();
  if (!uid || !VALID_ID_RE.test(uid) || uid.length > 128) {
    throw new Error('Invalid authenticated rider ID');
  }
  if (!E164_PHONE_RE.test(phone) || phone.length > 20) {
    throw new Error('Verified phone number missing from Firebase user');
  }

  const sanitizedName = (nameOverride || user.displayName || 'Smartrun Partner')
    .trim()
    .slice(0, 100) || 'Smartrun Partner';

  const docRef = doc(db, 'riders', uid);
  const path = `riders/${uid}`;

  let existingSnap;
  try {
    existingSnap = await getDoc(docRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }

  if (existingSnap.exists()) {
    const existingData = existingSnap.data();
    const nextName =
      nameOverride && nameOverride.trim().length > 0
        ? nameOverride.trim().slice(0, 100)
        : String(existingData.name || sanitizedName).slice(0, 100);
    try {
      await updateDoc(docRef, {
        name: nextName,
        updatedAt: serverTimestamp(),
        lastLoginAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
    return {
      uid,
      phone: String(existingData.phone || phone),
      name: nextName,
      kycStatus:
        (existingData.kycStatus as FirestoreRiderProfile['kycStatus']) || 'pending',
    };
  }

  try {
    await setDoc(docRef, {
      uid,
      phone,
      name: sanitizedName,
      kycStatus: 'pending',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      lastLoginAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  return {
    uid,
    phone,
    name: sanitizedName,
    kycStatus: 'pending',
  };
}

let cachedAuthorizedDomains: { domains: string[]; fetchedAt: number } | null = null;
const AUTHORIZED_DOMAINS_CACHE_TTL_MS = 60_000;

/**
 * Fetches Firebase Auth's public authorizedDomains list only on auth/captcha errors
 * so we can report the exact missing domain instead of a generic retry loop.
 */
export async function fetchFirebaseAuthorizedDomains(
  timeoutMs = 3500
): Promise<string[] | null> {
  const now = Date.now();
  if (
    cachedAuthorizedDomains &&
    now - cachedAuthorizedDomains.fetchedAt < AUTHORIZED_DOMAINS_CACHE_TTL_MS
  ) {
    return cachedAuthorizedDomains.domains;
  }

  const apiKey = firebaseConfig.apiKey;
  if (!apiKey) return null;

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/projects?key=${encodeURIComponent(apiKey)}`,
      { method: 'GET', signal: controller.signal }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { authorizedDomains?: unknown };
    if (!Array.isArray(data.authorizedDomains)) return null;
    const domains = data.authorizedDomains.filter(
      (item): item is string => typeof item === 'string' && item.trim().length > 0
    );
    cachedAuthorizedDomains = { domains, fetchedAt: now };
    return domains;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

export interface PhoneRecaptchaSession {
  verifier: RecaptchaVerifier;
  mode: RecaptchaMode;
  widgetId: number | null;
  readonly isDestroyed: boolean;
  prepare: () => void;
  reset: () => void;
  hide: () => void;
  destroy: () => void;
}

const RECAPTCHA_HOST_VISIBLE_NORMAL_CLASSES = [
  'fixed',
  'bottom-4',
  'left-1/2',
  '-translate-x-1/2',
  'z-50',
  'bg-white',
  'p-2',
  'rounded-xl',
  'shadow-lg',
  'border',
  'border-slate-200',
];

const RECAPTCHA_HOST_VISIBLE_INVISIBLE_CLASSES = [
  'fixed',
  'bottom-0',
  'right-0',
  'h-0',
  'w-0',
  'overflow-visible',
  'z-40',
];

const RECAPTCHA_HOST_HIDDEN_CLASSES = [
  'fixed',
  '-left-[10000px]',
  '-top-[10000px]',
  'w-0',
  'h-0',
  'overflow-hidden',
  'opacity-0',
  'pointer-events-none',
];

const ALL_RECAPTCHA_HOST_CLASSES = Array.from(
  new Set([
    ...RECAPTCHA_HOST_VISIBLE_NORMAL_CLASSES,
    ...RECAPTCHA_HOST_VISIBLE_INVISIBLE_CLASSES,
    ...RECAPTCHA_HOST_HIDDEN_CLASSES,
  ])
);

const RECAPTCHA_TEARDOWN_GRACE_MS = 2000;

function getOrCreateRecaptchaHost(hostId: string): HTMLDivElement {
  const existing = document.getElementById(hostId);
  if (existing instanceof HTMLDivElement) {
    return existing;
  }
  const host = document.createElement('div');
  host.id = hostId;
  host.setAttribute('data-smartrun-recaptcha-host', '1');
  document.body.appendChild(host);
  return host;
}

function setRecaptchaHostState(
  hostEl: HTMLDivElement,
  mode: RecaptchaMode,
  visible: boolean
): void {
  hostEl.classList.remove(...ALL_RECAPTCHA_HOST_CLASSES);
  if (!visible) {
    hostEl.classList.add(...RECAPTCHA_HOST_HIDDEN_CLASSES);
    hostEl.setAttribute('aria-hidden', 'true');
    return;
  }
  hostEl.removeAttribute('aria-hidden');
  hostEl.classList.add(
    ...(mode === 'normal'
      ? RECAPTCHA_HOST_VISIBLE_NORMAL_CLASSES
      : RECAPTCHA_HOST_VISIBLE_INVISIBLE_CLASSES)
  );
}

function getGrecaptchaApi(): {
  reset?: (widgetId?: number) => void;
  enterprise?: { reset?: (widgetId?: number) => void };
} | null {
  if (typeof window === 'undefined') return null;
  const candidate = (
    window as unknown as {
      grecaptcha?: {
        reset?: (widgetId?: number) => void;
        enterprise?: { reset?: (widgetId?: number) => void };
      };
    }
  ).grecaptcha;
  return candidate ?? null;
}

function resetGrecaptchaWidget(widgetId: number | null): void {
  if (widgetId === null) return;
  const api = getGrecaptchaApi();
  if (!api) return;
  try {
    if (typeof api.reset === 'function') {
      api.reset(widgetId);
    } else if (typeof api.enterprise?.reset === 'function') {
      api.enterprise.reset(widgetId);
    }
  } catch {
    // Ignore reset errors if widget was already cleared by reCAPTCHA internals
  }
}

function findRecaptchaChallengeWrappers(): HTMLElement[] {
  if (typeof document === 'undefined') return [];
  const rootEl = document.getElementById('root');
  const seen = new Set<HTMLElement>();
  const wrappers: HTMLElement[] = [];
  const frames = document.querySelectorAll<HTMLIFrameElement>(
    'iframe[src*="recaptcha/api2/bframe"], iframe[src*="recaptcha/enterprise/bframe"], iframe[title*="recaptcha challenge" i]'
  );
  frames.forEach((iframe) => {
    let node: HTMLElement | null = iframe.parentElement;
    while (node && node.parentElement && node.parentElement !== document.body) {
      node = node.parentElement;
    }
    if (node && node !== rootEl && !node.hasAttribute('data-smartrun-recaptcha-host') && !seen.has(node)) {
      seen.add(node);
      wrappers.push(node);
    }
  });
  return wrappers;
}

/**
 * Hides Google's body-attached challenge overlay using CSS without removing it
 * synchronously, so any pending recaptcha__en.js setTimeout calling `.style` on
 * its internal challenge container succeeds without throwing TypeError.
 */
function hideRecaptchaChallengeOverlays(): void {
  for (const wrapper of findRecaptchaChallengeWrappers()) {
    wrapper.setAttribute('data-smartrun-hidden-overlay', '1');
    wrapper.style.visibility = 'hidden';
    wrapper.style.opacity = '0';
    wrapper.style.top = '-10000px';
    wrapper.style.left = '-10000px';
    wrapper.style.pointerEvents = 'none';
  }
}

function restoreRecaptchaChallengeOverlays(): void {
  if (typeof document === 'undefined') return;
  const hidden = document.querySelectorAll<HTMLElement>('[data-smartrun-hidden-overlay="1"]');
  hidden.forEach((wrapper) => {
    wrapper.removeAttribute('data-smartrun-hidden-overlay');
    wrapper.style.pointerEvents = '';
  });
}

function deferRemoveElement(el: HTMLElement, delayMs = RECAPTCHA_TEARDOWN_GRACE_MS): void {
  el.style.display = 'none';
  el.style.pointerEvents = 'none';
  el.setAttribute('aria-hidden', 'true');
  window.setTimeout(() => {
    try {
      el.remove();
    } catch {
      // Already detached
    }
  }, delayMs);
}

/**
 * Mounts a RecaptchaVerifier inside a persistent body host (so React unmounts
 * never rip out nodes while Google's async challenge timers are running) and
 * provides reset()/hide() for clean reuse and non-destructive teardown.
 */
export async function createPhoneRecaptchaSession(
  mountEl: HTMLDivElement | null,
  options: {
    hostId?: string;
    mode?: RecaptchaMode;
    onExpired?: () => void;
    onError?: () => void;
  } = {}
): Promise<PhoneRecaptchaSession> {
  const mode: RecaptchaMode = options.mode ?? 'invisible';
  const hostEl =
    options.hostId && typeof document !== 'undefined'
      ? getOrCreateRecaptchaHost(options.hostId)
      : mountEl;

  if (!hostEl) {
    throw new Error('Verification widget is not ready. Please try again.');
  }

  // Defer removal of any previous child node so Google's in-flight timers can settle safely
  Array.from(hostEl.children).forEach((child) => {
    if (child instanceof HTMLElement) {
      deferRemoveElement(child);
    }
  });

  restoreRecaptchaChallengeOverlays();
  setRecaptchaHostState(hostEl, mode, true);

  const childEl = document.createElement('div');
  childEl.setAttribute('data-recaptcha-instance', `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
  hostEl.appendChild(childEl);

  const verifier = new RecaptchaVerifier(auth, childEl, {
    size: mode,
    'expired-callback': () => {
      options.onExpired?.();
    },
    'error-callback': () => {
      options.onError?.();
    },
  });

  let widgetId: number | null = null;
  let destroyed = false;

  const prepare = () => {
    if (destroyed) return;
    restoreRecaptchaChallengeOverlays();
    setRecaptchaHostState(hostEl, mode, true);
  };

  const reset = () => {
    if (destroyed) return;
    resetGrecaptchaWidget(widgetId);
    hideRecaptchaChallengeOverlays();
  };

  const hide = () => {
    resetGrecaptchaWidget(widgetId);
    hideRecaptchaChallengeOverlays();
    setRecaptchaHostState(hostEl, mode, false);
  };

  const destroy = () => {
    if (destroyed) return;
    destroyed = true;
    resetGrecaptchaWidget(widgetId);
    hideRecaptchaChallengeOverlays();
    try {
      verifier.clear();
    } catch {
      // Ignore cleanup errors from detached widgets
    }
    setRecaptchaHostState(hostEl, mode, false);
    deferRemoveElement(childEl);
  };

  try {
    const renderedId = await verifier.render();
    widgetId = typeof renderedId === 'number' ? renderedId : null;
  } catch (err) {
    destroy();
    throw err;
  }

  return {
    verifier,
    mode,
    get widgetId() {
      return widgetId;
    },
    get isDestroyed() {
      return destroyed;
    },
    prepare,
    reset,
    hide,
    destroy,
  };
}

export async function resolvePhoneAuthError(
  error: unknown,
  options: { usedVisibleMode?: boolean } = {}
): Promise<PhoneAuthErrorResolution> {
  const code = extractAuthErrorCode(error);
  const currentHostname =
    typeof window !== 'undefined' ? window.location.hostname : '';

  const needsDomainLookup =
    code === 'auth/captcha-check-failed' ||
    code === 'auth/unauthorized-domain' ||
    code === 'auth/invalid-app-credential';

  const authorizedDomains = needsDomainLookup
    ? await fetchFirebaseAuthorizedDomains()
    : null;

  return buildPhoneAuthErrorResolution({
    error,
    currentHostname,
    authorizedDomains,
    usedVisibleMode: options.usedVisibleMode,
  });
}

export function formatFirebaseAuthError(error: unknown): string {
  return formatBaseFirebaseAuthError(error);
}
