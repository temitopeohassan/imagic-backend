import config from '../config.js';
import { transaction } from '../db.js';
import { trySendMail } from '../lib/mailer.js';
import * as emails from '../emails/templates.js';

const FINAL_FAILURES = new Set(['failed', 'abandoned', 'reversed']);

// Records the outcome of a Paystack transaction. Called from both the browser
// redirect (verify) and the webhook, so it must be safe to run more than once.
// `tx` is Paystack's transaction object. Returns the payment's status.
export async function applyTransaction(tx) {
  const result = await transaction(async (db) => {
    const { rows } = await db.query(
      'SELECT * FROM payments WHERE reference = $1 FOR UPDATE',
      [tx.reference]
    );
    const payment = rows[0];
    if (!payment) return { status: 'unknown' };
    if (payment.status === 'success') return { status: 'success' };

    if (tx.status === 'success') {
      // Only accept the exact amount and currency we asked for.
      if (Number(tx.amount) !== payment.amount || tx.currency !== payment.currency) {
        console.error(
          `Payment ${tx.reference}: expected ${payment.amount} ${payment.currency}, got ${tx.amount} ${tx.currency}`
        );
        await db.query(
          `UPDATE payments SET status = 'failed', raw = $2, updated_at = now() WHERE id = $1`,
          [payment.id, tx]
        );
        return { status: 'failed' };
      }

      const paidAt = tx.paid_at || tx.paidAt || new Date().toISOString();
      await db.query(
        `UPDATE payments SET status = 'success', paid_at = $2, raw = $3, updated_at = now() WHERE id = $1`,
        [payment.id, paidAt, tx]
      );
      const inv = await db.query(
        `UPDATE invoices SET status = 'paid', paid_at = $2, updated_at = now()
         WHERE id = $1 AND status = 'sent'
         RETURNING id, number, total, currency, client_id`,
        [payment.invoice_id, paidAt]
      );
      // Invoice was already paid (or voided) another way; nothing to announce.
      if (!inv.rows[0]) return { status: 'success' };

      const people = await db.query(
        `SELECT u.name, u.email, c.company_name FROM users u
         JOIN clients c ON c.id = u.client_id
         WHERE u.client_id = $1 AND u.role = 'client'`,
        [inv.rows[0].client_id]
      );
      return { status: 'success', invoice: inv.rows[0], people: people.rows };
    }

    if (FINAL_FAILURES.has(tx.status)) {
      const status = tx.status === 'abandoned' ? 'abandoned' : 'failed';
      await db.query(
        `UPDATE payments SET status = $2, raw = $3, updated_at = now() WHERE id = $1`,
        [payment.id, status, tx]
      );
      return { status };
    }
    return { status: 'pending' };
  });

  // Emails go out after the transaction commits, only the first time it's paid.
  if (result.invoice) {
    const { invoice, people } = result;
    for (const p of people) {
      await trySendMail({ to: p.email, ...emails.paymentReceipt({ name: p.name, invoice }) });
    }
    await trySendMail({
      to: config.mail.studioInbox,
      ...emails.paymentToStudio({
        companyName: people[0]?.company_name || 'A client',
        invoice,
        reference: tx.reference,
      }),
    });
  }
  return result.status;
}
