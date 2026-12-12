// Minimal Paystack client: https://paystack.com/docs/api/transaction/
import crypto from 'node:crypto';
import config from '../config.js';
import { HttpError } from './http.js';

const BASE = 'https://api.paystack.co';

async function call(method, path, body) {
  if (!config.paystack.secretKey) {
    throw new HttpError(503, 'Online payment is not set up yet. Please contact us to pay.');
  }
  const res = await fetch(BASE + path, {
    method,
    headers: {
      Authorization: `Bearer ${config.paystack.secretKey}`,
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.status !== true) {
    console.error(`Paystack ${method} ${path} failed (${res.status}):`, json.message);
    throw new HttpError(502, 'The payment provider could not process this right now. Please try again.');
  }
  return json.data;
}

// amount is in minor units (kobo / cents). Returns { authorization_url, reference, ... }.
export function initializeTransaction({ email, amount, currency, reference, callbackUrl, metadata }) {
  return call('POST', '/transaction/initialize', {
    email,
    amount,
    currency,
    reference,
    callback_url: callbackUrl,
    metadata,
  });
}

export function verifyTransaction(reference) {
  return call('GET', `/transaction/verify/${encodeURIComponent(reference)}`);
}

// Webhooks are signed with HMAC-SHA512 of the raw body, keyed with the secret key.
export function isValidWebhookSignature(rawBody, signature) {
  if (!config.paystack.secretKey || !signature || !rawBody) return false;
  const expected = crypto
    .createHmac('sha512', config.paystack.secretKey)
    .update(rawBody)
    .digest('hex');
  const a = Buffer.from(expected);
  const b = Buffer.from(String(signature));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
