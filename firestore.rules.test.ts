/**
 * Phase 0 Security Test Specification for /riders/{riderId}
 * Verifies all "Dirty Dozen" adversarial payloads are rejected with PERMISSION_DENIED.
 * Intended to be run with @firebase/rules-unit-testing against the Firebase Emulator Suite.
 */

export interface DirtyDozenCase {
  id: string;
  description: string;
  auth: { uid: string; phone_number?: string; email_verified?: boolean } | null;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_PAYLOADS: DirtyDozenCase[] = [
  {
    id: 'DD-01',
    description: 'Unauthenticated get on rider profile',
    auth: null,
    operation: 'get',
    path: 'riders/rider_1',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-02',
    description: 'Cross-user PII read on another rider profile',
    auth: { uid: 'rider_1', phone_number: '+919876543210' },
    operation: 'get',
    path: 'riders/rider_2',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-03',
    description: 'Collection list scraping attempt on /riders',
    auth: { uid: 'rider_1', phone_number: '+919876543210' },
    operation: 'list',
    path: 'riders',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-04',
    description: 'UID spoofing inside payload on create',
    auth: { uid: 'rider_1', phone_number: '+919876543210' },
    operation: 'create',
    path: 'riders/rider_1',
    payload: {
      uid: 'rider_2',
      phone: '+919876543210',
      name: 'Spoofer',
      kycStatus: 'pending',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-05',
    description: 'Phone number spoofing on create',
    auth: { uid: 'rider_1', phone_number: '+919876543210' },
    operation: 'create',
    path: 'riders/rider_1',
    payload: {
      uid: 'rider_1',
      phone: '+919999999999',
      name: 'Spoofer',
      kycStatus: 'pending',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-06',
    description: 'KYC self-approval on create',
    auth: { uid: 'rider_1', phone_number: '+919876543210' },
    operation: 'create',
    path: 'riders/rider_1',
    payload: {
      uid: 'rider_1',
      phone: '+919876543210',
      name: 'Self Approver',
      kycStatus: 'verified',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-07',
    description: 'Shadow field injection (isAdmin: true) on create',
    auth: { uid: 'rider_1', phone_number: '+919876543210' },
    operation: 'create',
    path: 'riders/rider_1',
    payload: {
      uid: 'rider_1',
      phone: '+919876543210',
      name: 'Shadow Hacker',
      kycStatus: 'pending',
      isAdmin: true,
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-08',
    description: 'KYC privilege escalation on update',
    auth: { uid: 'rider_1', phone_number: '+919876543210' },
    operation: 'update',
    path: 'riders/rider_1',
    payload: {
      kycStatus: 'verified',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-09',
    description: 'Immutable createdAt modification on update',
    auth: { uid: 'rider_1', phone_number: '+919876543210' },
    operation: 'update',
    path: 'riders/rider_1',
    payload: {
      createdAt: '2020-01-01T00:00:00Z',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-10',
    description: 'Client-forged timestamp instead of serverTimestamp()',
    auth: { uid: 'rider_1', phone_number: '+919876543210' },
    operation: 'update',
    path: 'riders/rider_1',
    payload: {
      lastLoginAt: '2099-01-01T00:00:00Z',
      updatedAt: '2099-01-01T00:00:00Z',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-11',
    description: 'Oversized name field (resource exhaustion / value poisoning)',
    auth: { uid: 'rider_1', phone_number: '+919876543210' },
    operation: 'update',
    path: 'riders/rider_1',
    payload: {
      name: 'A'.repeat(250),
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-12',
    description: 'Unauthorized delete of rider document',
    auth: { uid: 'rider_1', phone_number: '+919876543210' },
    operation: 'delete',
    path: 'riders/rider_1',
    expected: 'PERMISSION_DENIED',
  },
];
