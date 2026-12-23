import { z } from 'zod';

/**
 * Normalizes a phone string into E.164 format and generates common lookup variants
 * (e.g. "+919876543210", "919876543210", "9876543210") to match existing DB records reliably.
 */
export function normalizePhoneVariants(rawPhone: string): {
  e164: string;
  variants: string[];
} {
  const cleaned = rawPhone.trim().replace(/[\s()-]/g, '');
  const digitsOnly = cleaned.replace(/\D/g, '');

  let e164: string;
  if (cleaned.startsWith('+')) {
    e164 = `+${digitsOnly}`;
  } else if (digitsOnly.length === 10) {
    e164 = `+91${digitsOnly}`;
  } else {
    e164 = `+${digitsOnly}`;
  }

  const variants = new Set<string>([e164, digitsOnly]);
  if (digitsOnly.length > 10 && digitsOnly.startsWith('91')) {
    variants.add(digitsOnly.slice(2));
  }
  if (digitsOnly.length === 10) {
    variants.add(`91${digitsOnly}`);
    variants.add(`+91${digitsOnly}`);
  }

  return {
    e164,
    variants: Array.from(variants),
  };
}

export const loginBodySchema = z.object({
  idToken: z.string().trim().min(20, 'Valid Firebase ID token is required').max(4096),
});

export const partnerStatusBodySchema = z.object({
  isOnline: z.boolean(),
});

export const orderIdParamSchema = z.object({
  id: z
    .string()
    .trim()
    .min(1, 'Order/delivery id is required')
    .max(128)
    .regex(/^[a-zA-Z0-9_-]+$/, 'Invalid order/delivery id format'),
});

export const orderStatusBodySchema = z.object({
  status: z.literal('picked_up'),
});

export const acceptOrderBodySchema = z.object({
  action: z.enum(['accept', 'reject']),
});

const safeDocumentNameSchema = z
  .string()
  .trim()
  .min(1, 'Document filename is required')
  .max(120)
  .regex(/^[a-zA-Z0-9._\-\s]+$/, 'Invalid document filename');

const safeOptionalStorageKeySchema = z
  .string()
  .trim()
  .max(200)
  .regex(
    /^[a-zA-Z0-9_-]+\/(aadhaar|pan|driving_license|vehicle_rc|vehicle_insurance|profile_photo)_[a-f0-9-]+\.(jpg|png|webp|pdf)$/,
    'Invalid document storage key'
  )
  .optional();

export const kycDocTypeSchema = z.enum([
  'aadhaar',
  'pan',
  'driving_license',
  'vehicle_rc',
  'vehicle_insurance',
  'profile_photo',
]);

export const kycUploadUrlBodySchema = z.object({
  docType: kycDocTypeSchema,
  mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']),
  fileSizeBytes: z.number().int().min(1).max(5 * 1024 * 1024),
  idToken: z.string().trim().min(20).max(4096).optional(),
});

export const partnerRegisterBodySchema = z
  .object({
    fullName: z.string().trim().min(2, 'Full name is required').max(100),
    phone: z
      .string()
      .trim()
      .transform((v) => v.replace(/[\s()-]/g, ''))
      .refine(
        (v) => /^(\+91)?[6-9]\d{9}$/.test(v),
        'Enter a valid 10-digit Indian mobile number'
      ),
    email: z.string().trim().email('Enter a valid email address').max(160),
    address: z.string().trim().min(5, 'Enter your residential address').max(300).optional(),
    emergencyContactName: z.string().trim().min(2).max(100).optional(),
    emergencyContactPhone: z
      .string()
      .trim()
      .transform((v) => v.replace(/[\s()-]/g, ''))
      .refine(
        (v) => !v || /^(\+91)?[6-9]\d{9}$/.test(v),
        'Enter a valid 10-digit emergency mobile number'
      )
      .optional(),
    hubZone: z
      .enum(['kolkata_salt_lake', 'kolkata_new_town', 'kolkata_park_street', 'howrah'])
      .optional(),
    dlNumber: z
      .string()
      .trim()
      .transform((v) => v.toUpperCase().replace(/[\s-]/g, ''))
      .refine((v) => !v || /^[A-Z0-9]{8,20}$/.test(v), 'Enter a valid driving licence number')
      .optional(),
    dlExpiry: z
      .string()
      .trim()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'DL expiry must be YYYY-MM-DD')
      .optional(),
    profilePhotoKey: safeOptionalStorageKeySchema,
    vehicleType: z.enum(['bike', 'scooter', 'ev', 'three_wheeler']),
    vehicleNumber: z
      .string()
      .trim()
      .transform((v) => v.toUpperCase().replace(/[\s-]/g, ''))
      .refine(
        (v) => /^[A-Z]{2}[0-9]{1,2}[A-Z]{0,3}[0-9]{4}$/.test(v),
        'Enter a valid Indian vehicle registration number (e.g. WB02AB1234)'
      ),
    documents: z.object({
      aadhaarFile: safeDocumentNameSchema,
      panFile: safeDocumentNameSchema,
      licenseFile: safeDocumentNameSchema,
      rcFile: safeDocumentNameSchema.optional(),
      insuranceFile: safeDocumentNameSchema.optional(),
      aadhaarKey: safeOptionalStorageKeySchema,
      panKey: safeOptionalStorageKeySchema,
      licenseKey: safeOptionalStorageKeySchema,
      rcKey: safeOptionalStorageKeySchema,
      insuranceKey: safeOptionalStorageKeySchema,
      aadhaarMime: z.enum(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']).optional(),
      panMime: z.enum(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']).optional(),
      licenseMime: z.enum(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']).optional(),
      aadhaarSize: z.number().int().min(1).max(5 * 1024 * 1024).optional(),
      panSize: z.number().int().min(1).max(5 * 1024 * 1024).optional(),
      licenseSize: z.number().int().min(1).max(5 * 1024 * 1024).optional(),
    }),
    payoutMethod: z.enum(['bank', 'upi']).default('bank'),
    bankAccountHolder: z.string().trim().min(2, 'Account holder name is required').max(100),
    bankAccountNumber: z
      .string()
      .trim()
      .regex(/^\d{9,18}$/, 'Account number must be 9 to 18 digits')
      .optional(),
    bankIfsc: z
      .string()
      .trim()
      .transform((v) => v.toUpperCase())
      .refine(
        (v) => !v || /^[A-Z]{4}0[A-Z0-9]{6}$/.test(v),
        'Enter a valid 11-character IFSC code'
      )
      .optional(),
    upiId: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9._-]{2,256}@[a-z]{2,64}$/, 'Enter a valid UPI ID (e.g. name@okaxis)')
      .optional(),
  })
  .superRefine((data, ctx) => {
    if (data.payoutMethod === 'upi') {
      if (!data.upiId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['upiId'],
          message: 'UPI ID is required when UPI payout is selected',
        });
      }
      return;
    }
    if (!data.bankAccountNumber) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['bankAccountNumber'],
        message: 'Bank account number is required',
      });
    }
    if (!data.bankIfsc) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['bankIfsc'],
        message: 'IFSC code is required',
      });
    }
  });

export const deliveryProofUrlBodySchema = z.object({
  mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  fileSizeBytes: z.number().int().min(1).max(5 * 1024 * 1024),
});

export const deliverOrderBodySchema = z.object({
  otp: z
    .string()
    .trim()
    .regex(/^\d{4,8}$/, 'OTP must be a 4 to 8 digit numeric code'),
  proofUrl: z
    .string()
    .trim()
    .max(2048)
    .refine((val) => {
      try {
        const u = new URL(val);
        return u.protocol === 'https:' && !['localhost', '127.0.0.1'].includes(u.hostname);
      } catch {
        return false;
      }
    }, 'Delivery proof URL must be a valid HTTPS link')
    .optional(),
  proofStorageKey: z
    .string()
    .trim()
    .max(220)
    .regex(/^[a-zA-Z0-9_-]+\/[a-zA-Z0-9_-]+\/[a-f0-9-]+\.(jpg|png|webp)$/, 'Invalid proof storage key')
    .optional(),
  recipientName: z.string().trim().min(1).max(100).optional(),
  codCollected: z.boolean().optional(),
  codAmount: z.number().finite().min(0).max(500000).optional(),
});

export const locationBodySchema = z.object({
  lat: z.number().finite().min(-90, 'Latitude must be >= -90').max(90, 'Latitude must be <= 90'),
  lng: z.number().finite().min(-180, 'Longitude must be >= -180').max(180, 'Longitude must be <= 180'),
  accuracy: z.number().finite().min(0, 'Accuracy must be >= 0').max(100000).optional().default(0),
  speed: z.number().finite().min(0, 'Speed must be >= 0').max(500).optional().default(0),
  deliveryId: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .regex(/^[a-zA-Z0-9_-]+$/, 'Invalid deliveryId format')
    .nullable()
    .optional(),
});

export const earningsQuerySchema = z.object({
  range: z.enum(['daily', 'week', 'month']).default('daily'),
});

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const shiftsQuerySchema = z
  .object({
    from: z.string().trim().regex(ISO_DATE_RE, 'from must be YYYY-MM-DD').optional(),
    to: z.string().trim().regex(ISO_DATE_RE, 'to must be YYYY-MM-DD').optional(),
  })
  .refine(
    (q) => {
      if (q.from && q.to) {
        return q.from <= q.to;
      }
      return true;
    },
    { message: 'from date must be before or equal to to date' }
  );

export const shiftBookBodySchema = z.object({
  dateId: z.string().trim().regex(ISO_DATE_RE, 'dateId must be YYYY-MM-DD'),
  slotId: z
    .string()
    .trim()
    .min(1, 'slotId is required')
    .max(64)
    .regex(/^[a-zA-Z0-9_-]+$/, 'Invalid slotId format'),
  action: z.enum(['book', 'cancel']),
});

export function formatZodError(error: z.ZodError): Array<{ path: string; message: string }> {
  return error.issues.map((issue) => ({
    path: issue.path.join('.') || 'body',
    message: issue.message,
  }));
}
