import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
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

export function formatFirebaseAuthError(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code)
      : '';

  switch (code) {
    case 'auth/invalid-phone-number':
      return 'Enter a valid 10-digit Indian mobile number.';
    case 'auth/missing-phone-number':
      return 'Mobile number is required.';
    case 'auth/invalid-verification-code':
      return 'Incorrect 6-digit OTP code. Please check and try again.';
    case 'auth/code-expired':
      return 'This OTP has expired. Tap Resend OTP to receive a new code.';
    case 'auth/too-many-requests':
      return 'Too many OTP attempts from this device. Please wait a few minutes and try again.';
    case 'auth/quota-exceeded':
      return 'SMS OTP quota exceeded for this project. Please try again later.';
    case 'auth/operation-not-allowed':
      return 'Phone OTP sign-in is not enabled yet in Firebase Authentication. Enable the Phone provider in Firebase Console.';
    case 'auth/unauthorized-domain':
      return 'This app domain is not authorized for Firebase Phone Auth. Add this domain under Firebase Console > Authentication > Settings > Authorized domains.';
    case 'auth/captcha-check-failed':
      return 'reCAPTCHA verification failed. Please try sending the OTP again.';
    case 'auth/network-request-failed':
      return 'Network error while contacting Firebase Authentication. Check your connection.';
    default:
      if (error instanceof Error && error.message) {
        return error.message;
      }
      return 'Unable to verify OTP right now. Please try again.';
  }
}
