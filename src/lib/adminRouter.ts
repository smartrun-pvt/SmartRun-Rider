import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { getSupabaseAdmin } from './supabase';
import { requireAdmin, requireAdminPermission } from './authMiddleware';
import { logger } from './logger';
import { formatZodError } from './schemas';
import { KYC_STORAGE_BUCKET, resolvePartnerAccountStatus } from './partnerSecurity';
import {
  computeSlaAnalytics,
  evaluateActiveDeliverySla,
  evaluateOrderAssignmentEligibility,
  maskSensitiveAdminFields,
} from './adminRbac';
import { dispatchPartnerPushBestEffort, type PushEventType } from './fcmDispatcher';
import { revokeAllPartnerRefreshSessions } from './mobileAuth';

const ACTIVE_DELIVERY_STATUSES = [
  'assigned',
  'arrived_pickup',
  'picked_up',
  'in_transit',
  'out_for_delivery',
  'arrived_customer',
] as const;

const partnerIdParamSchema = z.object({
  id: z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/),
});

const orderIdParamSchema = z.object({
  id: z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/),
});

const uuidParamSchema = z.object({
  id: z.string().trim().uuid('Invalid ticket id'),
});

const listPartnersQuerySchema = z.object({
  status: z.enum(['all', 'pending', 'approved', 'rejected', 'suspended']).default('all'),
  online: z.enum(['all', 'true', 'false']).default('all'),
  hub: z.string().trim().max(80).optional(),
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

const kycDecisionBodySchema = z
  .object({
    action: z.enum(['approve', 'reject']),
    reason: z.string().trim().max(300).optional(),
  })
  .superRefine((val, ctx) => {
    if (val.action === 'reject' && (!val.reason || val.reason.length < 3)) {
      ctx.addIssue({
        code: 'custom',
        path: ['reason'],
        message: 'A rejection reason (at least 3 characters) is required.',
      });
    }
  });

const statusDecisionBodySchema = z
  .object({
    action: z.enum(['activate', 'suspend']),
    reason: z.string().trim().max(300).optional(),
  })
  .superRefine((val, ctx) => {
    if (val.action === 'suspend' && (!val.reason || val.reason.length < 3)) {
      ctx.addIssue({
        code: 'custom',
        path: ['reason'],
        message: 'A suspension reason (at least 3 characters) is required.',
      });
    }
  });

const assignOrderBodySchema = z.object({
  partnerId: z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/),
  timeoutSeconds: z.coerce.number().int().min(15).max(300).default(60),
  note: z.string().trim().max(240).optional(),
});

const incentiveBodySchema = z.object({
  partnerId: z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/),
  type: z.enum(['incentive', 'adjustment']).default('incentive'),
  amount: z.coerce.number().finite().min(-5000).max(25000).refine((v) => v !== 0, {
    message: 'Amount must be non-zero',
  }),
  reason: z.string().trim().min(4, 'Reason must be at least 4 characters').max(240),
  deliveryId: z.string().trim().max(128).regex(/^[a-zA-Z0-9_-]+$/).optional(),
});

const complaintsQuerySchema = z.object({
  status: z.enum(['all', 'open', 'in_progress', 'resolved', 'closed']).default('all'),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

const complaintPatchBodySchema = z.object({
  status: z.enum(['open', 'in_progress', 'resolved', 'closed']),
  note: z.string().trim().max(400).optional(),
});

const announcementBodySchema = z.object({
  title: z.string().trim().min(3).max(100),
  body: z.string().trim().min(5).max(600),
  hubZone: z.string().trim().max(80).optional(),
  category: z.enum(['alert', 'shift', 'payout', 'kyc']).default('alert'),
});

const auditQuerySchema = z.object({
  partnerId: z.string().trim().max(128).regex(/^[a-zA-Z0-9_-]+$/).optional(),
  action: z.string().trim().max(80).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

const slaQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(90).default(7),
});

function isMissingTableOrCol(err: { code?: string | null } | null | undefined): boolean {
  return err?.code === '42P01' || err?.code === 'PGRST205' || err?.code === '42703' || err?.code === 'PGRST204';
}

function toNum(v: unknown): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string') {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return 0;
}

async function writeAuditLog(params: {
  actorId: string;
  actorRole: string;
  targetPartnerId?: string | null;
  action: string;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  try {
    const supabaseAdmin = getSupabaseAdmin();
    const { error } = await supabaseAdmin.from('partner_audit_logs').insert({
      actor_id: params.actorId,
      actor_role: params.actorRole,
      target_partner_id: params.targetPartnerId ?? null,
      action: params.action,
      metadata: params.metadata ?? {},
    });
    if (error && !isMissingTableOrCol(error)) {
      logger.warn('Failed writing admin audit log', { action: params.action, code: error.code });
    }
  } catch (err) {
    logger.warn('Audit log write exception', {
      action: params.action,
      error: err instanceof Error ? err.message : 'unknown',
    });
  }
}

async function notifyPartnerBestEffort(params: {
  partnerId: string;
  title: string;
  body: string;
  category: 'alert' | 'shift' | 'payout' | 'kyc';
  eventType?: PushEventType;
  data?: Record<string, string | number | boolean | null | undefined>;
  priority?: 'high' | 'normal';
}): Promise<void> {
  try {
    const supabaseAdmin = getSupabaseAdmin();
    const { error } = await supabaseAdmin.from('partner_notifications').insert({
      partner_id: params.partnerId,
      title: params.title,
      body: params.body,
      category: params.category,
      unread: true,
    });
    if (error && !isMissingTableOrCol(error)) {
      logger.warn('Failed inserting partner notification', {
        partnerId: params.partnerId,
        code: error.code,
      });
    }
    const pushEvent: PushEventType =
      params.eventType ??
      (params.category === 'kyc'
        ? 'kyc_updated'
        : params.category === 'payout'
          ? 'incentive'
          : 'announcement');
    await dispatchPartnerPushBestEffort(supabaseAdmin, {
      partnerId: params.partnerId,
      eventType: pushEvent,
      title: params.title,
      body: params.body,
      data: params.data,
      priority: params.priority,
    });
  } catch {
    // Non-blocking best-effort notification
  }
}

/**
 * Mounts all RBAC-protected Admin & Operations endpoints under /api/admin.
 * Every route strictly requires requireAdmin + granular requireAdminPermission.
 */
export function createAdminRouter(): Router {
  const router = Router();
  router.use(requireAdmin);

  // GET /api/admin/partners?status=&online=&hub=&q=&limit=
  router.get(
    '/partners',
    requireAdminPermission('partners:read'),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const parsed = listPartnersQuerySchema.safeParse(req.query);
        if (!parsed.success) {
          res.status(400).json({ success: false, error: formatZodError(parsed.error) });
          return;
        }

        const { status, online, hub, q, limit } = parsed.data;
        const supabaseAdmin = getSupabaseAdmin();

        let query = supabaseAdmin
          .from('delivery_partners')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(limit);

        if (online === 'true') query = query.eq('is_online', true);
        if (online === 'false') query = query.eq('is_online', false);

        const { data, error } = await query;
        if (error) {
          logger.error('Admin list partners failed', { code: error.code });
          res.status(502).json({ success: false, error: 'Failed loading delivery partners.' });
          return;
        }

        const searchTerm = q?.toLowerCase() ?? '';
        const hubTerm = hub?.toLowerCase() ?? '';

        const partners = (data ?? [])
          .map((row): Record<string, unknown> => {
            const raw = row as Record<string, unknown>;
            const resolvedStatus = resolvePartnerAccountStatus(raw as {
              account_status?: string | null;
              kyc_status?: string | null;
              is_active?: boolean | null;
            });
            return {
              ...maskSensitiveAdminFields(raw),
              account_status: resolvedStatus,
            };
          })
          .filter((p) => {
            if (status !== 'all' && p.account_status !== status) return false;
            if (hubTerm) {
              const pHub = String(p.hub_zone ?? '').toLowerCase();
              if (!pHub.includes(hubTerm)) return false;
            }
            if (searchTerm) {
              const haystack = `${String(p.id ?? '')} ${String(p.name ?? '')} ${String(p.full_name ?? '')} ${String(p.phone ?? '')} ${String(p.email ?? '')} ${String(p.vehicle_number ?? '')}`.toLowerCase();
              if (!haystack.includes(searchTerm)) return false;
            }
            return true;
          });

        res.status(200).json({
          success: true,
          count: partners.length,
          partners,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  // GET /api/admin/partners/:id (masked payout + short-lived signed KYC document URLs)
  router.get(
    '/partners/:id',
    requireAdminPermission('partners:read'),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const param = partnerIdParamSchema.safeParse(req.params);
        if (!param.success) {
          res.status(400).json({ success: false, error: formatZodError(param.error) });
          return;
        }

        const partnerId = param.data.id;
        const supabaseAdmin = getSupabaseAdmin();

        const { data: partner, error: partnerErr } = await supabaseAdmin
          .from('delivery_partners')
          .select('*')
          .eq('id', partnerId)
          .maybeSingle<Record<string, unknown>>();

        if (partnerErr) {
          res.status(502).json({ success: false, error: 'Failed loading partner record.' });
          return;
        }
        if (!partner) {
          res.status(404).json({ success: false, error: 'Partner not found.' });
          return;
        }

        const [docsRes, payoutRes] = await Promise.all([
          supabaseAdmin
            .from('partner_documents')
            .select('id, doc_type, storage_key, mime_type, status, rejection_note, uploaded_at')
            .eq('partner_id', partnerId),
          supabaseAdmin
            .from('partner_payout_accounts')
            .select('id, payout_method, account_holder, ifsc_code, account_last4, upi_masked, is_verified, updated_at')
            .eq('partner_id', partnerId)
            .maybeSingle(),
        ]);

        if (docsRes.error && !isMissingTableOrCol(docsRes.error)) {
          logger.warn('Failed loading partner_documents for admin detail', {
            partnerId,
            code: docsRes.error.code,
          });
        }
        if (payoutRes.error && !isMissingTableOrCol(payoutRes.error)) {
          logger.warn('Failed loading partner_payout_accounts for admin detail', {
            partnerId,
            code: payoutRes.error.code,
          });
        }

        const rawDocs = !docsRes.error && Array.isArray(docsRes.data) ? docsRes.data : [];
        const documents = await Promise.all(
          rawDocs.map(async (doc) => {
            let signedUrl: string | null = null;
            if (typeof doc.storage_key === 'string' && doc.storage_key.length > 0) {
              try {
                const { data: signed } = await supabaseAdmin.storage
                  .from(KYC_STORAGE_BUCKET)
                  .createSignedUrl(doc.storage_key, 300);
                signedUrl = signed?.signedUrl ?? null;
              } catch {
                signedUrl = null;
              }
            }
            return {
              ...doc,
              signedUrl,
              signedUrlExpiresIn: signedUrl ? 300 : null,
            };
          })
        );

        res.status(200).json({
          success: true,
          partner: {
            ...maskSensitiveAdminFields(partner),
            account_status: resolvePartnerAccountStatus(partner as {
              account_status?: string | null;
              kyc_status?: string | null;
              is_active?: boolean | null;
            }),
          },
          documents,
          payoutAccount: !payoutRes.error ? payoutRes.data ?? null : null,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  // PATCH /api/admin/partners/:id/kyc
  router.patch(
    '/partners/:id/kyc',
    requireAdminPermission('partners:kyc'),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const param = partnerIdParamSchema.safeParse(req.params);
        const body = kycDecisionBodySchema.safeParse(req.body);
        if (!param.success) {
          res.status(400).json({ success: false, error: formatZodError(param.error) });
          return;
        }
        if (!body.success) {
          res.status(400).json({ success: false, error: formatZodError(body.error) });
          return;
        }

        const partnerId = param.data.id;
        const { action, reason } = body.data;
        const admin = req.admin!;
        const nowIso = new Date().toISOString();
        const supabaseAdmin = getSupabaseAdmin();

        const updatePayload =
          action === 'approve'
            ? {
                kyc_status: 'verified',
                account_status: 'approved',
                is_active: true,
                rejection_reason: null,
                updated_at: nowIso,
              }
            : {
                kyc_status: 'rejected',
                account_status: 'rejected',
                is_active: false,
                is_online: false,
                rejection_reason: reason ?? 'KYC documents did not pass verification',
                updated_at: nowIso,
              };

        const { data: updated, error } = await supabaseAdmin
          .from('delivery_partners')
          .update(updatePayload)
          .eq('id', partnerId)
          .select('*')
          .maybeSingle<Record<string, unknown>>();

        if (error) {
          res.status(502).json({ success: false, error: 'Failed updating partner KYC status.' });
          return;
        }
        if (!updated) {
          res.status(404).json({ success: false, error: 'Partner not found.' });
          return;
        }

        await Promise.all([
          writeAuditLog({
            actorId: admin.userId,
            actorRole: admin.role,
            targetPartnerId: partnerId,
            action: action === 'approve' ? 'admin_kyc_approved' : 'admin_kyc_rejected',
            metadata: { reason: reason ?? null },
          }),
          notifyPartnerBestEffort({
            partnerId,
            title: action === 'approve' ? 'KYC Approved — Ready to Go Online' : 'KYC Verification Update',
            body:
              action === 'approve'
                ? 'Your SmartRUN partner documents are verified. You can now switch Online to accept Kolkata orders.'
                : `Your verification requires attention: ${reason ?? 'Please re-upload valid documents.'}`,
            category: 'kyc',
          }),
        ]);

        res.status(200).json({
          success: true,
          partner: maskSensitiveAdminFields(updated),
          kyc_status: updated.kyc_status,
          account_status: resolvePartnerAccountStatus(updated as {
            account_status?: string | null;
            kyc_status?: string | null;
            is_active?: boolean | null;
          }),
          updatedAt: nowIso,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  // PATCH /api/admin/partners/:id/status (activate / suspend)
  router.patch(
    '/partners/:id/status',
    requireAdminPermission('partners:status'),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const param = partnerIdParamSchema.safeParse(req.params);
        const body = statusDecisionBodySchema.safeParse(req.body);
        if (!param.success) {
          res.status(400).json({ success: false, error: formatZodError(param.error) });
          return;
        }
        if (!body.success) {
          res.status(400).json({ success: false, error: formatZodError(body.error) });
          return;
        }

        const partnerId = param.data.id;
        const { action, reason } = body.data;
        const admin = req.admin!;
        const nowIso = new Date().toISOString();
        const supabaseAdmin = getSupabaseAdmin();

        const updatePayload =
          action === 'activate'
            ? {
                account_status: 'approved',
                is_active: true,
                suspended_reason: null,
                updated_at: nowIso,
              }
            : {
                account_status: 'suspended',
                is_active: false,
                is_online: false,
                suspended_reason: reason ?? 'Suspended by SmartRUN Operations',
                updated_at: nowIso,
              };

        const { data: updated, error } = await supabaseAdmin
          .from('delivery_partners')
          .update(updatePayload)
          .eq('id', partnerId)
          .select('*')
          .maybeSingle<Record<string, unknown>>();

        if (error) {
          res.status(502).json({ success: false, error: 'Failed updating partner status.' });
          return;
        }
        if (!updated) {
          res.status(404).json({ success: false, error: 'Partner not found.' });
          return;
        }

        await Promise.all([
          writeAuditLog({
            actorId: admin.userId,
            actorRole: admin.role,
            targetPartnerId: partnerId,
            action: action === 'activate' ? 'admin_partner_activated' : 'admin_partner_suspended',
            metadata: { reason: reason ?? null },
          }),
          action === 'suspend'
            ? revokeAllPartnerRefreshSessions({
                supabaseAdmin,
                partnerId,
                reason: 'admin_suspended',
              })
            : Promise.resolve(),
          notifyPartnerBestEffort({
            partnerId,
            title: action === 'activate' ? 'Account Reactivated' : 'Account Suspended',
            body:
              action === 'activate'
                ? 'Your SmartRUN partner account is active again. Welcome back.'
                : `Your account was suspended: ${reason ?? 'Contact Kolkata dispatch support.'}`,
            category: 'alert',
            eventType: 'partner_status',
            priority: 'high',
          }),
        ]);

        res.status(200).json({
          success: true,
          partner: maskSensitiveAdminFields(updated),
          account_status: resolvePartnerAccountStatus(updated as {
            account_status?: string | null;
            kyc_status?: string | null;
            is_active?: boolean | null;
          }),
          updatedAt: nowIso,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  // GET /api/admin/fleet/live
  router.get(
    '/fleet/live',
    requireAdminPermission('fleet:read'),
    async (_req: Request, res: Response, next: NextFunction) => {
      try {
        const supabaseAdmin = getSupabaseAdmin();
        const [partnersRes, activeDeliveriesRes] = await Promise.all([
          supabaseAdmin
            .from('delivery_partners')
            .select('id, name, full_name, hub_zone, vehicle_type, is_online, is_active, account_status, kyc_status, current_lat, current_lng, last_seen_at')
            .eq('is_active', true),
          supabaseAdmin
            .from('deliveries')
            .select('id, delivery_partner_id, status, hub_zone, created_at')
            .in('status', [...ACTIVE_DELIVERY_STATUSES]),
        ]);

        if (partnersRes.error) {
          res.status(502).json({ success: false, error: 'Failed loading live fleet.' });
          return;
        }

        const activeByPartner = new Map<string, { id: string; status: string }>();
        for (const d of activeDeliveriesRes.data ?? []) {
          if (typeof d.delivery_partner_id === 'string') {
            activeByPartner.set(d.delivery_partner_id, { id: String(d.id), status: String(d.status) });
          }
        }

        const fleet = (partnersRes.data ?? [])
          .filter((p) => p.is_online === true || activeByPartner.has(String(p.id)))
          .map((p) => ({
            id: p.id,
            name: p.name || p.full_name || 'Partner',
            hubZone: p.hub_zone ?? null,
            vehicleType: p.vehicle_type ?? null,
            isOnline: Boolean(p.is_online),
            lat: p.current_lat ?? null,
            lng: p.current_lng ?? null,
            lastSeenAt: p.last_seen_at ?? null,
            activeDelivery: activeByPartner.get(String(p.id)) ?? null,
          }));

        res.status(200).json({
          success: true,
          count: fleet.length,
          fleet,
          generatedAt: new Date().toISOString(),
        });
      } catch (err) {
        next(err);
      }
    }
  );

  // GET /api/admin/deliveries/active
  router.get(
    '/deliveries/active',
    requireAdminPermission('deliveries:read'),
    async (_req: Request, res: Response, next: NextFunction) => {
      try {
        const supabaseAdmin = getSupabaseAdmin();
        const [deliveriesRes, lockoutsRes] = await Promise.all([
          supabaseAdmin
            .from('deliveries')
            .select('*')
            .in('status', ['pending', ...ACTIVE_DELIVERY_STATUSES])
            .order('created_at', { ascending: true })
            .limit(200),
          supabaseAdmin
            .from('delivery_otp_attempts')
            .select('delivery_id, partner_id, failed_attempts')
            .gte('failed_attempts', 5),
        ]);

        if (deliveriesRes.error) {
          res.status(502).json({ success: false, error: 'Failed loading active deliveries.' });
          return;
        }
        if (lockoutsRes.error && !isMissingTableOrCol(lockoutsRes.error)) {
          logger.warn('Failed loading delivery_otp_attempts lockouts', { code: lockoutsRes.error.code });
        }

        const lockedDeliveryIds = new Set<string>(
          (!lockoutsRes.error ? lockoutsRes.data ?? [] : []).map((r) => String(r.delivery_id))
        );

        const nowMs = Date.now();
        const deliveries = (deliveriesRes.data ?? []).map((row) => {
          const safe = maskSensitiveAdminFields(row as Record<string, unknown>);
          const sla = evaluateActiveDeliverySla({
            createdAt: typeof safe.created_at === 'string' ? safe.created_at : null,
            status: String(safe.status ?? ''),
            nowMs,
          });
          return {
            ...safe,
            sla,
            otpLocked: lockedDeliveryIds.has(String(safe.id)),
          };
        });

        res.status(200).json({
          success: true,
          count: deliveries.length,
          deliveries,
          generatedAt: new Date(nowMs).toISOString(),
        });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/admin/orders/:id/assign
  router.post(
    '/orders/:id/assign',
    requireAdminPermission('orders:assign'),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const param = orderIdParamSchema.safeParse(req.params);
        const body = assignOrderBodySchema.safeParse(req.body);
        if (!param.success) {
          res.status(400).json({ success: false, error: formatZodError(param.error) });
          return;
        }
        if (!body.success) {
          res.status(400).json({ success: false, error: formatZodError(body.error) });
          return;
        }

        const orderId = param.data.id;
        const { partnerId, timeoutSeconds, note } = body.data;
        const admin = req.admin!;
        const supabaseAdmin = getSupabaseAdmin();

        const [partnerRes, orderRes] = await Promise.all([
          supabaseAdmin.from('delivery_partners').select('*').eq('id', partnerId).maybeSingle(),
          supabaseAdmin.from('deliveries').select('id, status, delivery_partner_id').eq('id', orderId).maybeSingle(),
        ]);

        if (partnerRes.error || orderRes.error) {
          res.status(502).json({ success: false, error: 'Database lookup failed during assignment.' });
          return;
        }
        if (!partnerRes.data) {
          res.status(404).json({ success: false, error: 'Target partner not found.' });
          return;
        }
        if (!orderRes.data) {
          res.status(404).json({ success: false, error: 'Delivery order not found.' });
          return;
        }

        const eligibility = evaluateOrderAssignmentEligibility(partnerRes.data);
        if (!eligibility.eligible) {
          res.status(409).json({ success: false, error: eligibility.reason });
          return;
        }

        const currentStatus = String(orderRes.data.status ?? '').toLowerCase();
        if (currentStatus === 'delivered' || currentStatus === 'cancelled') {
          res.status(409).json({ success: false, error: `Cannot assign a ${currentStatus} delivery.` });
          return;
        }

        const nowIso = new Date().toISOString();
        const expiresIso = new Date(Date.now() + timeoutSeconds * 1000).toISOString();

        let updateRes = await supabaseAdmin
          .from('deliveries')
          .update({
            delivery_partner_id: partnerId,
            status: 'offered',
            offer_expires_at: expiresIso,
            updated_at: nowIso,
          })
          .eq('id', orderId)
          .select('id, status, delivery_partner_id, offer_expires_at, updated_at')
          .maybeSingle();

        if (updateRes.error && isMissingTableOrCol(updateRes.error)) {
          updateRes = await supabaseAdmin
            .from('deliveries')
            .update({
              delivery_partner_id: partnerId,
              status: 'offered',
              updated_at: nowIso,
            })
            .eq('id', orderId)
            .select('id, status, delivery_partner_id, updated_at')
            .maybeSingle();
        }

        if (updateRes.error) {
          res.status(502).json({ success: false, error: 'Failed assigning delivery.' });
          return;
        }

        await Promise.all([
          writeAuditLog({
            actorId: admin.userId,
            actorRole: admin.role,
            targetPartnerId: partnerId,
            action: 'admin_order_assigned',
            metadata: {
              orderId,
              previousPartnerId: orderRes.data.delivery_partner_id ?? null,
              timeoutSeconds,
              note: note ?? null,
            },
          }),
          notifyPartnerBestEffort({
            partnerId,
            title: 'New Delivery Offer',
            body: `Order #${orderId} is offered to you. Accept before timer expires.`,
            category: 'alert',
            eventType: 'order_offered',
            priority: 'high',
            data: { orderId, offerExpiresAt: expiresIso, timeoutSeconds },
          }),
        ]);

        res.status(200).json({
          success: true,
          orderId,
          partnerId,
          status: 'offered',
          offerExpiresAt: expiresIso,
          assignmentExpiresAt: expiresIso,
          updatedAt: nowIso,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  // GET /api/admin/partners/:id/earnings
  router.get(
    '/partners/:id/earnings',
    requireAdminPermission('earnings:read'),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const param = partnerIdParamSchema.safeParse(req.params);
        if (!param.success) {
          res.status(400).json({ success: false, error: formatZodError(param.error) });
          return;
        }

        const partnerId = param.data.id;
        const supabaseAdmin = getSupabaseAdmin();
        let query = await supabaseAdmin
          .from('rider_earnings')
          .select('*')
          .eq('delivery_partner_id', partnerId)
          .order('created_at', { ascending: false })
          .limit(200);

        if (query.error && isMissingTableOrCol(query.error)) {
          query = await supabaseAdmin
            .from('rider_earnings')
            .select('*')
            .eq('rider_id', partnerId)
            .order('created_at', { ascending: false })
            .limit(200);
        }

        if (query.error) {
          res.status(502).json({ success: false, error: 'Failed loading partner earnings.' });
          return;
        }

        const rows = (query.data ?? []) as Record<string, unknown>[];
        const initialSummary = {
          totalAmount: 0,
          basePay: 0,
          surgePay: 0,
          tips: 0,
          incentive: 0,
          adjustments: 0,
          count: 0,
        };
        const summary = rows.reduce<typeof initialSummary>(
          (acc, r) => ({
            totalAmount: acc.totalAmount + toNum(r.total_amount ?? r.amount),
            basePay: acc.basePay + toNum(r.base_pay),
            surgePay: acc.surgePay + toNum(r.surge_pay),
            tips: acc.tips + toNum(r.tips ?? r.tip),
            incentive: acc.incentive + toNum(r.incentive),
            adjustments: acc.adjustments + toNum(r.adjustments),
            count: acc.count + 1,
          }),
          initialSummary
        );

        res.status(200).json({
          success: true,
          partnerId,
          summary,
          items: rows,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/admin/incentives
  router.post(
    '/incentives',
    requireAdminPermission('incentives:write'),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const body = incentiveBodySchema.safeParse(req.body);
        if (!body.success) {
          res.status(400).json({ success: false, error: formatZodError(body.error) });
          return;
        }

        const { partnerId, type, amount, reason, deliveryId } = body.data;
        const admin = req.admin!;
        const supabaseAdmin = getSupabaseAdmin();

        const { data: partner } = await supabaseAdmin
          .from('delivery_partners')
          .select('id')
          .eq('id', partnerId)
          .maybeSingle();

        if (!partner) {
          res.status(404).json({ success: false, error: 'Partner not found.' });
          return;
        }

        const nowIso = new Date().toISOString();
        const roundedAmount = Math.round(amount * 100) / 100;
        const rowPayload = {
          delivery_partner_id: partnerId,
          delivery_id: deliveryId ?? null,
          base_pay: 0,
          surge_pay: 0,
          tips: 0,
          incentive: type === 'incentive' ? roundedAmount : 0,
          adjustments: type === 'adjustment' ? roundedAmount : 0,
          amount: roundedAmount,
          earned_at: nowIso,
        };

        const { data: inserted, error } = await supabaseAdmin
          .from('rider_earnings')
          .insert(rowPayload)
          .select('*')
          .maybeSingle();

        if (error) {
          res.status(502).json({ success: false, error: 'Failed recording incentive/adjustment.' });
          return;
        }

        await Promise.all([
          writeAuditLog({
            actorId: admin.userId,
            actorRole: admin.role,
            targetPartnerId: partnerId,
            action: type === 'incentive' ? 'admin_incentive_issued' : 'admin_adjustment_issued',
            metadata: { amount: roundedAmount, reason, deliveryId: deliveryId ?? null },
          }),
          notifyPartnerBestEffort({
            partnerId,
            title: type === 'incentive' ? `Incentive Added: ₹${roundedAmount}` : `Earnings Adjustment: ₹${roundedAmount}`,
            body: reason,
            category: 'payout',
          }),
        ]);

        res.status(201).json({
          success: true,
          entry: inserted ?? rowPayload,
          createdAt: nowIso,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  // GET /api/admin/complaints
  router.get(
    '/complaints',
    requireAdminPermission('complaints:read'),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const parsed = complaintsQuerySchema.safeParse(req.query);
        if (!parsed.success) {
          res.status(400).json({ success: false, error: formatZodError(parsed.error) });
          return;
        }

        const { status, limit } = parsed.data;
        const supabaseAdmin = getSupabaseAdmin();
        let query = supabaseAdmin
          .from('partner_support_tickets')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(limit);

        if (status !== 'all') query = query.eq('status', status);

        const { data, error } = await query;
        if (error && isMissingTableOrCol(error)) {
          res.status(200).json({ success: true, count: 0, complaints: [] });
          return;
        }
        if (error) {
          res.status(502).json({ success: false, error: 'Failed loading support complaints.' });
          return;
        }

        const complaints = data ?? [];
        res.status(200).json({ success: true, count: complaints.length, complaints });
      } catch (err) {
        next(err);
      }
    }
  );

  // PATCH /api/admin/complaints/:id
  router.patch(
    '/complaints/:id',
    requireAdminPermission('complaints:write'),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const param = uuidParamSchema.safeParse(req.params);
        const body = complaintPatchBodySchema.safeParse(req.body);
        if (!param.success) {
          res.status(400).json({ success: false, error: formatZodError(param.error) });
          return;
        }
        if (!body.success) {
          res.status(400).json({ success: false, error: formatZodError(body.error) });
          return;
        }

        const ticketId = param.data.id;
        const { status, note } = body.data;
        const admin = req.admin!;
        const nowIso = new Date().toISOString();
        const supabaseAdmin = getSupabaseAdmin();

        const { data: updated, error } = await supabaseAdmin
          .from('partner_support_tickets')
          .update({ status, updated_at: nowIso })
          .eq('id', ticketId)
          .select('*')
          .maybeSingle();

        if (error) {
          res.status(502).json({ success: false, error: 'Failed updating complaint ticket.' });
          return;
        }
        if (!updated) {
          res.status(404).json({ success: false, error: 'Complaint ticket not found.' });
          return;
        }

        await Promise.all([
          writeAuditLog({
            actorId: admin.userId,
            actorRole: admin.role,
            targetPartnerId: typeof updated.partner_id === 'string' ? updated.partner_id : null,
            action: 'admin_complaint_updated',
            metadata: { ticketId, status, note: note ?? null },
          }),
          typeof updated.partner_id === 'string'
            ? notifyPartnerBestEffort({
                partnerId: updated.partner_id,
                title: `Support Ticket ${status.replace('_', ' ')}`,
                body: note || `Your ticket "${String(updated.subject ?? 'Support request')}" is now ${status.replace('_', ' ')}.`,
                category: 'alert',
                eventType: 'support_update',
                data: { ticketId, status },
              })
            : Promise.resolve(),
        ]);

        res.status(200).json({
          success: true,
          complaint: updated,
          updatedAt: nowIso,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/admin/announcements
  router.post(
    '/announcements',
    requireAdminPermission('announcements:write'),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const body = announcementBodySchema.safeParse(req.body);
        if (!body.success) {
          res.status(400).json({ success: false, error: formatZodError(body.error) });
          return;
        }

        const { title, body: messageBody, hubZone, category } = body.data;
        const admin = req.admin!;
        const supabaseAdmin = getSupabaseAdmin();

        const { data: partners, error: partnersErr } = await supabaseAdmin
          .from('delivery_partners')
          .select('id, hub_zone')
          .eq('is_active', true);

        if (partnersErr) {
          res.status(502).json({ success: false, error: 'Failed loading recipient partners.' });
          return;
        }

        const hubTerm = hubZone?.trim().toLowerCase() ?? '';
        const recipients = (partners ?? [])
          .filter((p) => !hubTerm || String(p.hub_zone ?? '').toLowerCase().includes(hubTerm))
          .map((p) => String(p.id));

        if (recipients.length > 0) {
          const notifications = recipients.map((partnerId) => ({
            partner_id: partnerId,
            title,
            body: messageBody,
            category,
            unread: true,
          }));
          const { error: notifyErr } = await supabaseAdmin.from('partner_notifications').insert(notifications);
          if (notifyErr && !isMissingTableOrCol(notifyErr)) {
            res.status(502).json({ success: false, error: 'Failed dispatching announcement notifications.' });
            return;
          }
        }

        await supabaseAdmin.from('partner_announcements').insert({
          title,
          body: messageBody,
          hub_zone: hubZone ?? null,
          category,
          recipients_count: recipients.length,
          created_by: admin.userId,
        });

        await writeAuditLog({
          actorId: admin.userId,
          actorRole: admin.role,
          targetPartnerId: null,
          action: 'admin_announcement_sent',
          metadata: { title, hubZone: hubZone ?? 'ALL', recipientsCount: recipients.length },
        });

        res.status(201).json({
          success: true,
          recipientsCount: recipients.length,
          hubZone: hubZone ?? null,
          sentAt: new Date().toISOString(),
        });
      } catch (err) {
        next(err);
      }
    }
  );

  // GET /api/admin/analytics/sla?days=7
  router.get(
    '/analytics/sla',
    requireAdminPermission('analytics:read'),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const parsed = slaQuerySchema.safeParse(req.query);
        if (!parsed.success) {
          res.status(400).json({ success: false, error: formatZodError(parsed.error) });
          return;
        }

        const { days } = parsed.data;
        const sinceIso = new Date(Date.now() - days * 86400 * 1000).toISOString();
        const supabaseAdmin = getSupabaseAdmin();

        const { data, error } = await supabaseAdmin
          .from('deliveries')
          .select('id, status, hub_zone, created_at, picked_up_at, delivered_at')
          .gte('created_at', sinceIso)
          .limit(2000);

        if (error) {
          res.status(502).json({ success: false, error: 'Failed computing SLA analytics.' });
          return;
        }

        const analytics = computeSlaAnalytics(data ?? []);
        res.status(200).json({
          success: true,
          days,
          since: sinceIso,
          analytics,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  // GET /api/admin/audit-logs?partnerId=&action=&limit=
  router.get(
    '/audit-logs',
    requireAdminPermission('audit:read'),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const parsed = auditQuerySchema.safeParse(req.query);
        if (!parsed.success) {
          res.status(400).json({ success: false, error: formatZodError(parsed.error) });
          return;
        }

        const { partnerId, action, limit } = parsed.data;
        const supabaseAdmin = getSupabaseAdmin();

        let query = supabaseAdmin
          .from('partner_audit_logs')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(limit);

        if (partnerId) query = query.eq('target_partner_id', partnerId);
        if (action) query = query.eq('action', action);

        const { data, error } = await query;
        if (error && isMissingTableOrCol(error)) {
          res.status(200).json({ success: true, count: 0, logs: [] });
          return;
        }
        if (error) {
          res.status(502).json({ success: false, error: 'Failed loading audit logs.' });
          return;
        }

        const logs = data ?? [];
        res.status(200).json({ success: true, count: logs.length, logs });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
