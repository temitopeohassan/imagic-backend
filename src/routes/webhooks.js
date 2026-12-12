// POST /api/webhooks/paystack — set this URL in the Paystack dashboard
// (Settings > API Keys & Webhooks).
import express, { Router } from 'express';
import { isValidWebhookSignature } from '../lib/paystack.js';
import { applyTransaction } from '../services/payments.js';

const router = Router();

// The signature covers the exact bytes sent, so read the body raw.
router.post('/paystack', express.raw({ type: '*/*', limit: '1mb' }), async (req, res) => {
  if (!isValidWebhookSignature(req.body, req.get('x-paystack-signature'))) {
    return res.sendStatus(401);
  }
  let event;
  try {
    event = JSON.parse(req.body.toString('utf8'));
  } catch {
    return res.sendStatus(400);
  }

  if (event.event === 'charge.success' && event.data?.reference) {
    await applyTransaction(event.data);
  }
  // Acknowledge everything else so Paystack doesn't keep retrying.
  res.sendStatus(200);
});

export default router;
