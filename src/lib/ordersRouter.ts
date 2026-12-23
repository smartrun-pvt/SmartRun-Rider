import { Router, type Request, type Response, type NextFunction } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseAdmin } from './supabase';
import { requireRider } from './authMiddleware';
import { logger } from './logger';
import {
  acceptOrderBodySchema,
  deliverOrderBodySchema,
  deliveryProofUrlBodySchema,
  formatZodError,
  orderIdParamSchema,
  orderStatusBodySchema,
} from './schemas';
import { resolvePartnerAccountStatus } from './partnerSecurity';
import { classifyAssignmentRpcError } from './orderAssignment';
import {
  DELIVERY_PROOF_BUCKET,
  buildDeliveryProofStorageKey,
  isValidDeliveryProofKey,
} from './deliveryCompletion';
import { maskPhoneForDisplay } from './locationTracker';
import { MAX_WRONG_OTP_ATTEMPTS, otpAttemptGuard } from './guards';

function isWrongOtpError(msg: string): boolean {
  const lower = msg.toLowerCase();
  return (
    lower.includes('invalid otp') ||
    lower.includes('wrong otp') ||
    lower.includes('incorrect otp') ||
    lower.includes('otp mismatch')
  );
}

// Defensively strip plaintext delivery OTP fields before sending any order row to the client
function stripSensitiveOrderFields(order: unknown): unknown {
  if (!order || typeof order !== 'object' || Array.isArray(order)) return order;
  const copy = { ...(order as Record<string, unknown>) };
  delete copy.delivery_otp;
  delete copy.deliveryOtp;
  delete copy.customer_otp;
  delete copy.otp;
  delete copy.otp_hash;
  return copy;
}

function isMissingDbObject(error: { code?: string | null } | null | undefined): boolean {
  return error?.code === '42P01' || error?.code === 'PGRST205' || error?.code === '42883' || error?.code === 'PGRST202';
}

async function callRpcWithParamFallback(
  client: SupabaseClient,
  rpcName: string,
  primaryParams: Record<string, unknown>,
  fallbackParams: Record<string, unknown>
): Promise<{ data: unknown; error: { code?: string; message?: string } | null }> {
  const first = await client.rpc(rpcName, primaryParams);
  if (
    first.error &&
    (first.error.code === 'PGRST202' ||
      (first.error.message || '').toLowerCase().includes('could not find the function'))
  ) {
    const second = await client.rpc(rpcName, fallbackParams);
    return { data: second.data, error: second.error };
  }
  return { data: first.data, error: first.error };
}

export function createOrdersRouter(): Router {
  const router = Router();

  async function requeueExpiredOffersBestEffort(): Promise<void> {
    try {
      const supabaseAdmin = getSupabaseAdmin();
      const { error } = await supabaseAdmin.rpc('requeue_expired_delivery_offers');
      if (error && !isMissingDbObject(error)) {
        logger.warn('requeue_expired_delivery_offers failed', { code: error.code });
      }
    } catch {
      // Ignore if migration not applied yet or transient hiccup
    }
  }

  async function checkDbOtpLock(
    partnerId: string,
    deliveryId: string
  ): Promise<{ locked: boolean; useMemoryFallback: boolean }> {
    try {
      const supabaseAdmin = getSupabaseAdmin();
      const { data, error } = await supabaseAdmin
        .from('delivery_otp_attempts')
        .select('failed_attempts,locked_until')
        .eq('partner_id', partnerId)
        .eq('delivery_id', deliveryId)
        .maybeSingle();

      if (error) {
        if (isMissingDbObject(error)) {
          return { locked: otpAttemptGuard.isLocked(partnerId, deliveryId).locked, useMemoryFallback: true };
        }
        return { locked: otpAttemptGuard.isLocked(partnerId, deliveryId).locked, useMemoryFallback: true };
      }
      if (!data) return { locked: false, useMemoryFallback: false };
      const row = data as { failed_attempts?: number; locked_until?: string | null };
      const lockedByTime = Boolean(row.locked_until && new Date(row.locked_until).getTime() > Date.now());
      const lockedByCount = (row.failed_attempts ?? 0) >= MAX_WRONG_OTP_ATTEMPTS;
      return { locked: lockedByTime || lockedByCount, useMemoryFallback: false };
    } catch {
      return { locked: otpAttemptGuard.isLocked(partnerId, deliveryId).locked, useMemoryFallback: true };
    }
  }

  async function recordDbOtpFailure(
    partnerId: string,
    deliveryId: string
  ): Promise<{ attempts: number; remaining: number; locked: boolean }> {
    try {
      const supabaseAdmin = getSupabaseAdmin();
      const { data, error } = await supabaseAdmin.rpc('record_delivery_otp_failure', {
        p_partner_id: partnerId,
        p_delivery_id: deliveryId,
        p_max_attempts: MAX_WRONG_OTP_ATTEMPTS,
        p_lock_minutes: 30,
      });
      if (!error && data && typeof data === 'object') {
        const res = data as { attempts?: number; remaining?: number; locked?: boolean };
        return {
          attempts: Number(res.attempts ?? 1),
          remaining: Number(res.remaining ?? Math.max(0, MAX_WRONG_OTP_ATTEMPTS - 1)),
          locked: Boolean(res.locked),
        };
      }
    } catch {
      // Fallback below if Stage 7 migration not yet applied
    }
    return otpAttemptGuard.recordFailure(partnerId, deliveryId);
  }

  async function clearDbOtpAttempts(partnerId: string, deliveryId: string): Promise<void> {
    otpAttemptGuard.clear(partnerId, deliveryId);
    try {
      const supabaseAdmin = getSupabaseAdmin();
      await supabaseAdmin
        .from('delivery_otp_attempts')
        .delete()
        .eq('partner_id', partnerId)
        .eq('delivery_id', deliveryId);
    } catch {
      // Ignore pre-migration missing table
    }
  }

  // GET /api/orders (strips plaintext OTPs defensively)
  router.get('/orders', requireRider, async (req: Request, res: Response, next: NextFunction) => {
    try {
      await requeueExpiredOffersBestEffort();
      const supabaseUser = req.supabaseUser!;
      const { data, error } = await supabaseUser.rpc('rider_my_deliveries');

      if (error) {
        logger.error('RPC rider_my_deliveries failed', {
          partnerId: req.rider!.id,
          code: error.code,
        });
        res.status(502).json({
          success: false,
          error: 'Failed to fetch assigned deliveries',
        });
        return;
      }

      res.status(200).json({
        success: true,
        serverTime: new Date().toISOString(),
        orders: Array.isArray(data) ? data.map(stripSensitiveOrderFields) : [],
      });
    } catch (err) {
      next(err);
    }
  });

  // POST /api/orders/:id/accept
  router.post('/orders/:id/accept', requireRider, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const paramParsed = orderIdParamSchema.safeParse(req.params);
      if (!paramParsed.success) {
        res.status(400).json({ success: false, error: 'Invalid order id', details: formatZodError(paramParsed.error) });
        return;
      }

      const bodyParsed = acceptOrderBodySchema.safeParse(req.body);
      if (!bodyParsed.success) {
        res.status(400).json({
          success: false,
          error: 'Invalid action payload. Expected "accept" or "reject".',
          details: formatZodError(bodyParsed.error),
        });
        return;
      }

      const rider = req.rider!;
      const { action } = bodyParsed.data;
      const deliveryId = paramParsed.data.id;
      const accountStatus = resolvePartnerAccountStatus(rider);

      if (action === 'accept' && (!rider.is_online || accountStatus !== 'approved')) {
        res.status(403).json({
          success: false,
          error:
            accountStatus === 'suspended'
              ? 'Your partner account has been suspended. Contact support.'
              : 'You must be verified and online to accept deliveries',
          account_status: accountStatus,
        });
        return;
      }

      const supabaseUser = req.supabaseUser!;
      const rpcName = action === 'accept' ? 'rider_accept_delivery' : 'rider_reject_delivery';
      const { data, error } = await callRpcWithParamFallback(
        supabaseUser,
        rpcName,
        { p_delivery_id: deliveryId },
        { delivery_id: deliveryId }
      );

      if (error) {
        const classified = classifyAssignmentRpcError(error, action);
        logger.warn(`RPC ${rpcName} rejected`, {
          partnerId: rider.id,
          deliveryId,
          code: error.code,
          httpStatus: classified.statusCode,
        });
        res.status(classified.statusCode).json({
          success: false,
          code: classified.code,
          error: classified.message,
        });
        return;
      }

      res.status(200).json({
        success: true,
        orderId: deliveryId,
        status: action === 'accept' ? 'assigned' : 'rejected',
        updatedAt: new Date().toISOString(),
        data: data ?? null,
      });
    } catch (err) {
      next(err);
    }
  });

  // POST /api/orders/:id/timeout
  router.post('/orders/:id/timeout', requireRider, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const paramParsed = orderIdParamSchema.safeParse(req.params);
      if (!paramParsed.success) {
        res.status(400).json({ success: false, error: 'Invalid order id', details: formatZodError(paramParsed.error) });
        return;
      }

      const deliveryId = paramParsed.data.id;
      const rider = req.rider!;
      await requeueExpiredOffersBestEffort();

      const supabaseUser = req.supabaseUser!;
      const { error } = await callRpcWithParamFallback(
        supabaseUser,
        'rider_reject_delivery',
        { p_delivery_id: deliveryId, p_reason: 'offer_timeout' },
        { delivery_id: deliveryId }
      );

      if (error) {
        const classified = classifyAssignmentRpcError(error, 'reject');
        logger.warn('Order offer timeout release skipped/rejected', {
          partnerId: rider.id,
          deliveryId,
          code: error.code,
          httpStatus: classified.statusCode,
        });
        res.status(classified.statusCode).json({
          success: false,
          code: classified.code,
          error: classified.message,
        });
        return;
      }

      res.status(200).json({
        success: true,
        orderId: deliveryId,
        status: 'pending',
        reassigned: true,
        updatedAt: new Date().toISOString(),
      });
    } catch (err) {
      next(err);
    }
  });

  // POST /api/orders/:id/arrived-pickup
  router.post('/orders/:id/arrived-pickup', requireRider, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const paramParsed = orderIdParamSchema.safeParse(req.params);
      if (!paramParsed.success) {
        res.status(400).json({ success: false, error: 'Invalid order id', details: formatZodError(paramParsed.error) });
        return;
      }
      const deliveryId = paramParsed.data.id;
      const { data, error } = await req.supabaseUser!.rpc('rider_mark_arrived_pickup', {
        p_delivery_id: deliveryId,
      });
      if (error) {
        const classified = classifyAssignmentRpcError(error, 'pickup');
        res.status(classified.statusCode).json({ success: false, code: classified.code, error: classified.message });
        return;
      }
      res.status(200).json({
        success: true,
        orderId: deliveryId,
        status: 'arrived_pickup',
        updatedAt: new Date().toISOString(),
        data: data ?? null,
      });
    } catch (err) {
      next(err);
    }
  });

  // POST /api/orders/:id/arrived-customer
  router.post('/orders/:id/arrived-customer', requireRider, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const paramParsed = orderIdParamSchema.safeParse(req.params);
      if (!paramParsed.success) {
        res.status(400).json({ success: false, error: 'Invalid order id', details: formatZodError(paramParsed.error) });
        return;
      }
      const deliveryId = paramParsed.data.id;
      const { data, error } = await req.supabaseUser!.rpc('rider_mark_arrived_customer', {
        p_delivery_id: deliveryId,
      });
      if (error) {
        const classified = classifyAssignmentRpcError(error, 'deliver');
        res.status(classified.statusCode).json({ success: false, code: classified.code, error: classified.message });
        return;
      }
      res.status(200).json({
        success: true,
        orderId: deliveryId,
        status: 'arrived_customer',
        updatedAt: new Date().toISOString(),
        data: data ?? null,
      });
    } catch (err) {
      next(err);
    }
  });

  // POST /api/orders/:id/proof-url (signed upload URL to private delivery-proofs bucket)
  router.post('/orders/:id/proof-url', requireRider, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const paramParsed = orderIdParamSchema.safeParse(req.params);
      if (!paramParsed.success) {
        res.status(400).json({ success: false, error: 'Invalid order id', details: formatZodError(paramParsed.error) });
        return;
      }
      const bodyParsed = deliveryProofUrlBodySchema.safeParse(req.body);
      if (!bodyParsed.success) {
        res.status(400).json({
          success: false,
          error: 'Invalid delivery proof image metadata. Expected JPG, PNG, or WebP up to 5 MB.',
          details: formatZodError(bodyParsed.error),
        });
        return;
      }

      const rider = req.rider!;
      const deliveryId = paramParsed.data.id;
      const keyResult = buildDeliveryProofStorageKey(rider.id, deliveryId, bodyParsed.data.mimeType);
      if ('error' in keyResult) {
        res.status(400).json({ success: false, error: keyResult.error });
        return;
      }

      const supabaseAdmin = getSupabaseAdmin();
      const { data: deliveryRow, error: ownerErr } = await supabaseAdmin
        .from('deliveries')
        .select('id,delivery_partner_id,status')
        .eq('id', deliveryId)
        .maybeSingle();

      if (!ownerErr && deliveryRow) {
        const ownerId = (deliveryRow as { delivery_partner_id?: string | null }).delivery_partner_id;
        if (ownerId && ownerId !== rider.id) {
          res.status(403).json({
            success: false,
            error: 'You are not assigned to this delivery.',
          });
          return;
        }
      }

      const { data, error } = await supabaseAdmin.storage
        .from(DELIVERY_PROOF_BUCKET)
        .createSignedUploadUrl(keyResult.storageKey);

      if (error || !data?.signedUrl) {
        logger.error('Failed creating delivery proof signed upload URL', {
          partnerId: rider.id,
          deliveryId,
          message: error?.message,
        });
        res.status(503).json({
          success: false,
          error: 'Delivery proof storage is currently unavailable. Please retry shortly.',
        });
        return;
      }

      res.status(200).json({
        success: true,
        bucket: DELIVERY_PROOF_BUCKET,
        storageKey: keyResult.storageKey,
        uploadUrl: data.signedUrl,
        token: data.token,
        expiresIn: 300,
      });
    } catch (err) {
      next(err);
    }
  });

  // PATCH /api/orders/:id/status (Body: { status: 'picked_up' })
  router.patch('/orders/:id/status', requireRider, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const paramParsed = orderIdParamSchema.safeParse(req.params);
      if (!paramParsed.success) {
        res.status(400).json({ success: false, error: 'Invalid order id', details: formatZodError(paramParsed.error) });
        return;
      }

      const bodyParsed = orderStatusBodySchema.safeParse(req.body);
      if (!bodyParsed.success) {
        res.status(400).json({
          success: false,
          error: 'Invalid status payload. Only status "picked_up" is allowed on this endpoint.',
          details: formatZodError(bodyParsed.error),
        });
        return;
      }

      const deliveryId = paramParsed.data.id;
      const { data, error } = await callRpcWithParamFallback(
        req.supabaseUser!,
        'rider_mark_picked_up',
        { p_delivery_id: deliveryId },
        { delivery_id: deliveryId }
      );

      if (error) {
        const classified = classifyAssignmentRpcError(error, 'pickup');
        logger.warn('RPC rider_mark_picked_up rejected', {
          partnerId: req.rider!.id,
          deliveryId,
          code: error.code,
          httpStatus: classified.statusCode,
        });
        res.status(classified.statusCode).json({
          success: false,
          code: classified.code,
          error: classified.message,
        });
        return;
      }

      res.status(200).json({
        success: true,
        orderId: deliveryId,
        status: 'picked_up',
        updatedAt: new Date().toISOString(),
        data: data ?? null,
      });
    } catch (err) {
      next(err);
    }
  });

  // POST /api/orders/:id/deliver (server-side OTP + DB-backed lockout + proof key + COD confirmation)
  router.post('/orders/:id/deliver', requireRider, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const paramParsed = orderIdParamSchema.safeParse(req.params);
      if (!paramParsed.success) {
        res.status(400).json({ success: false, error: 'Invalid order id', details: formatZodError(paramParsed.error) });
        return;
      }

      const bodyParsed = deliverOrderBodySchema.safeParse(req.body);
      if (!bodyParsed.success) {
        res.status(400).json({
          success: false,
          error: 'Invalid delivery completion payload',
          details: formatZodError(bodyParsed.error),
        });
        return;
      }

      const riderId = req.rider!.id;
      const deliveryId = paramParsed.data.id;
      const { otp, proofUrl, proofStorageKey, recipientName, codCollected, codAmount } = bodyParsed.data;

      if (proofStorageKey && !isValidDeliveryProofKey(proofStorageKey, riderId, deliveryId)) {
        res.status(400).json({
          success: false,
          error: 'Invalid delivery proof storage key for this partner and order.',
        });
        return;
      }

      const lockState = await checkDbOtpLock(riderId, deliveryId);
      if (lockState.locked) {
        res.status(429).json({
          success: false,
          error: `Maximum ${MAX_WRONG_OTP_ATTEMPTS} wrong OTP attempts reached for this delivery. Contact support.`,
          attemptsRemaining: 0,
        });
        return;
      }

      if (!otpAttemptGuard.acquireInFlight(riderId, deliveryId)) {
        res.status(409).json({
          success: false,
          error: 'OTP verification already in progress for this delivery',
        });
        return;
      }

      try {
        const supabaseUser = req.supabaseUser!;
        const primaryParams: Record<string, unknown> = {
          p_delivery_id: deliveryId,
          p_otp: otp,
        };
        if (proofUrl) primaryParams.p_proof_url = proofUrl;
        if (recipientName) primaryParams.p_recipient_name = recipientName;

        const { data, error } = await callRpcWithParamFallback(
          supabaseUser,
          'rider_complete_delivery',
          primaryParams,
          { delivery_id: deliveryId, otp }
        );

        const rpcReturnedFailure =
          data === false ||
          (data && typeof data === 'object' && 'success' in data && (data as { success?: boolean }).success === false);

        if (error || rpcReturnedFailure) {
          const failureMsg =
            error?.message ||
            (data && typeof data === 'object' && 'error' in data ? String((data as { error?: unknown }).error) : '') ||
            'Invalid OTP';

          if (rpcReturnedFailure || isWrongOtpError(failureMsg)) {
            const failResult = await recordDbOtpFailure(riderId, deliveryId);
            logger.warn('Failed delivery OTP attempt', {
              partnerId: riderId,
              deliveryId,
              attempts: failResult.attempts,
              locked: failResult.locked,
            });

            if (failResult.locked) {
              res.status(429).json({
                success: false,
                error: `Maximum ${MAX_WRONG_OTP_ATTEMPTS} wrong OTP attempts reached for this delivery. Contact support.`,
                attemptsRemaining: 0,
              });
              return;
            }

            res.status(400).json({
              success: false,
              error: 'Incorrect delivery OTP',
              attemptsRemaining: failResult.remaining,
            });
            return;
          }

          const classified = classifyAssignmentRpcError({ code: error?.code, message: failureMsg }, 'deliver');
          res.status(classified.statusCode).json({
            success: false,
            code: classified.code,
            error: classified.message,
          });
          return;
        }

        // Persist proof key, COD confirmation, and status history best-effort (ignores missing pre-migration columns)
        const supabaseAdmin = getSupabaseAdmin();
        if (proofStorageKey || codCollected !== undefined) {
          const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
          if (proofStorageKey) patch.proof_storage_key = proofStorageKey;
          if (codCollected !== undefined) patch.cod_collected = Boolean(codCollected);
          if (codCollected && typeof codAmount === 'number') patch.cod_collected_amount = codAmount;
          const { error: patchErr } = await supabaseAdmin
            .from('deliveries')
            .update(patch)
            .eq('id', deliveryId)
            .eq('delivery_partner_id', riderId);
          if (patchErr && !isMissingDbObject(patchErr) && patchErr.code !== '42703') {
            logger.warn('Failed persisting proof/COD metadata post-delivery', {
              partnerId: riderId,
              deliveryId,
              code: patchErr.code,
            });
          }
        }
        await supabaseAdmin
          .from('delivery_status_history')
          .insert({
            delivery_id: deliveryId,
            actor_partner_id: riderId,
            from_status: 'arrived_customer',
            to_status: 'delivered',
            metadata: {
              has_proof_key: Boolean(proofStorageKey),
              cod_collected: Boolean(codCollected),
            },
          })
          .then(({ error: histErr }) => {
            if (histErr && !isMissingDbObject(histErr)) {
              logger.warn('Failed recording delivery_status_history', { deliveryId, code: histErr.code });
            }
          });

        await clearDbOtpAttempts(riderId, deliveryId);

        res.status(200).json({
          success: true,
          orderId: deliveryId,
          status: 'delivered',
          updatedAt: new Date().toISOString(),
          data: data ?? null,
        });
      } finally {
        otpAttemptGuard.releaseInFlight(riderId, deliveryId);
      }
    } catch (err) {
      next(err);
    }
  });

  // GET /api/orders/:id/contact (stage-gated masked customer contact — never leaks raw phone)
  router.get('/orders/:id/contact', requireRider, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const paramParsed = orderIdParamSchema.safeParse(req.params);
      if (!paramParsed.success) {
        res.status(400).json({ success: false, error: 'Invalid order id', details: formatZodError(paramParsed.error) });
        return;
      }

      const riderId = req.rider!.id;
      const deliveryId = paramParsed.data.id;
      const supabaseAdmin = getSupabaseAdmin();

      const { data: row, error } = await supabaseAdmin
        .from('deliveries')
        .select('id,delivery_partner_id,status,customer_name,customer_phone')
        .eq('id', deliveryId)
        .maybeSingle();

      if (error) {
        if (isMissingDbObject(error) || error.code === '42703') {
          res.status(503).json({
            success: false,
            error: 'Customer contact service is temporarily unavailable.',
          });
          return;
        }
        logger.error('Failed loading delivery contact metadata', { partnerId: riderId, deliveryId, code: error.code });
        res.status(502).json({ success: false, error: 'Could not load masked contact details.' });
        return;
      }

      if (!row) {
        res.status(404).json({ success: false, error: 'Delivery not found.' });
        return;
      }

      const delivery = row as {
        id: string;
        delivery_partner_id?: string | null;
        status?: string | null;
        customer_name?: string | null;
        customer_phone?: string | null;
      };

      if (delivery.delivery_partner_id !== riderId) {
        res.status(403).json({ success: false, error: 'You are not assigned to this delivery.' });
        return;
      }

      const status = String(delivery.status ?? '').toLowerCase();
      const allowedStatuses = new Set(['picked_up', 'in_transit', 'out_for_delivery', 'arrived_customer']);
      if (!allowedStatuses.has(status)) {
        res.status(403).json({
          success: false,
          error: 'Customer contact is only available after pickup and before delivery completion.',
        });
        return;
      }

      const proxyRaw = process.env.MASKED_CALL_PROXY_NUMBER?.trim() || '';
      const hasProxy = /^\+?[0-9]{6,15}$/.test(proxyRaw);

      res.status(200).json({
        success: true,
        orderId: deliveryId,
        customerName: delivery.customer_name || 'Customer',
        maskedPhone: maskPhoneForDisplay(delivery.customer_phone),
        callMode: hasProxy ? 'masked_proxy' : 'unavailable',
        proxyNumber: hasProxy ? proxyRaw : null,
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
