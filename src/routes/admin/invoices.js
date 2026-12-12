// Admin: invoices. Drafts are editable; sending emails the client and makes the
// invoice payable in their dashboard.
import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import config from '../../config.js';
import { query, transaction } from '../../db.js';
import { notFound } from '../../lib/http.js';
import { trySendMail } from '../../lib/mailer.js';
import { CURRENCIES } from '../../lib/money.js';
import { createInvoice, setInvoiceItems } from '../../services/invoices.js';
import * as emails from '../../emails/templates.js';
import { conflict, DateStr, uuidParam } from './util.js';

const router = Router();

const Item = z.object({
  description: z.string().trim().min(1, 'Each line needs a description').max(300),
  quantity: z
    .number()
    .positive('Quantity must be more than 0')
    .max(99999999)
    .refine((q) => Math.abs(q * 100 - Math.round(q * 100)) < 1e-6, 'Use up to 2 decimal places'),
  // Minor units (kobo / cents).
  unitAmount: z.number().int().min(0).max(1e13),
});

const InvoiceFields = {
  projectId: z.uuid().nullish(),
  currency: z.enum(CURRENCIES),
  dueDate: DateStr,
  notes: z.string().max(5000).optional().default(''),
  items: z.array(Item).min(1, 'Add at least one line item').max(100),
};

const STATUS = z.enum(['draft', 'sent', 'paid', 'void']);

function toSummary(i) {
  return {
    id: i.id,
    number: i.number,
    currency: i.currency,
    total: i.total,
    status: i.status,
    issueDate: i.issue_date,
    dueDate: i.due_date,
    paidAt: i.paid_at,
    sentAt: i.sent_at,
    client: { id: i.client_id, companyName: i.company_name },
    projectName: i.project_name,
  };
}

async function checkProject(db, projectId, clientId) {
  if (!projectId) return;
  const { rows } = await db.query('SELECT 1 FROM projects WHERE id = $1 AND client_id = $2', [projectId, clientId]);
  if (!rows.length) throw conflict('That project belongs to a different client');
}

router.get('/invoices', async (req, res) => {
  const params = [];
  const where = [];
  if (req.query.clientId) {
    params.push(uuidParam(req.query.clientId));
    where.push(`i.client_id = $${params.length}`);
  }
  if (req.query.status === 'overdue') {
    where.push(`i.status = 'sent' AND i.due_date < current_date`);
  } else if (req.query.status) {
    params.push(STATUS.parse(req.query.status));
    where.push(`i.status = $${params.length}`);
  }
  const { rows } = await query(
    `SELECT i.*, c.company_name, p.name AS project_name
     FROM invoices i JOIN clients c ON c.id = i.client_id
     LEFT JOIN projects p ON p.id = i.project_id
     ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
     ORDER BY i.created_at DESC`,
    params
  );
  res.json({ invoices: rows.map(toSummary) });
});

router.post('/invoices', async (req, res) => {
  const b = z.object({ clientId: z.uuid(), ...InvoiceFields }).parse(req.body ?? {});
  const inv = await transaction(async (db) => {
    const c = await db.query('SELECT 1 FROM clients WHERE id = $1', [b.clientId]);
    if (!c.rows.length) throw notFound('Client not found');
    await checkProject(db, b.projectId, b.clientId);
    return createInvoice(db, { ...b, projectId: b.projectId ?? null, status: 'draft' });
  });
  res.status(201).json(inv);
});

async function loadInvoice(id) {
  const { rows } = await query(
    `SELECT i.*, c.company_name, p.name AS project_name
     FROM invoices i JOIN clients c ON c.id = i.client_id
     LEFT JOIN projects p ON p.id = i.project_id WHERE i.id = $1`,
    [id]
  );
  if (!rows[0]) throw notFound('Invoice not found');
  return rows[0];
}

router.get('/invoices/:id', async (req, res) => {
  const id = uuidParam(req.params.id, 'Invoice not found');
  const inv = await loadInvoice(id);
  const [items, payments, contacts] = await Promise.all([
    query(
      `SELECT id, description, quantity, unit_amount, amount FROM invoice_items
       WHERE invoice_id = $1 ORDER BY position`,
      [id]
    ),
    query(
      `SELECT id, provider, reference, amount, currency, status, paid_at, note, created_at
       FROM payments WHERE invoice_id = $1 ORDER BY created_at DESC`,
      [id]
    ),
    query(
      `SELECT name, email, password_hash IS NOT NULL AS active FROM users WHERE client_id = $1`,
      [inv.client_id]
    ),
  ]);
  res.json({
    ...toSummary(inv),
    projectId: inv.project_id,
    notes: inv.notes,
    items: items.rows.map((it) => ({
      id: it.id,
      description: it.description,
      quantity: Number(it.quantity),
      unitAmount: it.unit_amount,
      amount: it.amount,
    })),
    payments: payments.rows.map((p) => ({
      id: p.id,
      provider: p.provider,
      reference: p.reference,
      amount: p.amount,
      currency: p.currency,
      status: p.status,
      paidAt: p.paid_at,
      note: p.note,
      createdAt: p.created_at,
    })),
    contacts: contacts.rows,
    clientLink: `${config.clientAppUrl}/invoices/${inv.id}`,
  });
});

router.put('/invoices/:id', async (req, res) => {
  const id = uuidParam(req.params.id, 'Invoice not found');
  const b = z.object(InvoiceFields).parse(req.body ?? {});
  await transaction(async (db) => {
    const { rows } = await db.query('SELECT status, client_id FROM invoices WHERE id = $1 FOR UPDATE', [id]);
    if (!rows[0]) throw notFound('Invoice not found');
    if (rows[0].status !== 'draft') throw conflict('Only draft invoices can be edited');
    await checkProject(db, b.projectId, rows[0].client_id);
    await db.query(
      `UPDATE invoices SET project_id = $2, currency = $3, due_date = $4, notes = $5, updated_at = now()
       WHERE id = $1`,
      [id, b.projectId ?? null, b.currency, b.dueDate, b.notes]
    );
    await setInvoiceItems(db, id, b.items);
  });
  res.json({ ok: true });
});

router.delete('/invoices/:id', async (req, res) => {
  const id = uuidParam(req.params.id, 'Invoice not found');
  const { rows } = await query('SELECT status FROM invoices WHERE id = $1', [id]);
  if (!rows[0]) throw notFound('Invoice not found');
  if (rows[0].status !== 'draft') throw conflict('Only drafts can be deleted. Void a sent invoice instead.');
  await query('DELETE FROM invoices WHERE id = $1', [id]);
  res.json({ ok: true });
});

// Sends a draft (or re-sends an open invoice as a reminder) to the client's logins.
router.post('/invoices/:id/send', async (req, res) => {
  const id = uuidParam(req.params.id, 'Invoice not found');
  const inv = await transaction(async (db) => {
    const { rows } = await db.query('SELECT * FROM invoices WHERE id = $1 FOR UPDATE', [id]);
    const inv = rows[0];
    if (!inv) throw notFound('Invoice not found');
    if (!['draft', 'sent'].includes(inv.status)) throw conflict(`This invoice is ${inv.status}`);
    if (inv.total <= 0) throw conflict('The invoice total must be more than zero');
    const reminder = inv.status === 'sent';
    await db.query(
      `UPDATE invoices SET status = 'sent', sent_at = now(),
         issue_date = CASE WHEN status = 'draft' THEN current_date ELSE issue_date END,
         updated_at = now() WHERE id = $1`,
      [id]
    );
    return { ...inv, reminder };
  });

  const people = await query('SELECT name, email FROM users WHERE client_id = $1', [inv.client_id]);
  let sent = 0;
  for (const p of people.rows) {
    if (await trySendMail({ to: p.email, ...emails.invoiceSent({ name: p.name, invoice: inv, reminder: inv.reminder }) })) {
      sent++;
    }
  }
  res.json({ ok: true, emailed: sent, recipients: people.rows.length });
});

// Records a payment made outside Paystack (bank transfer, cash).
router.post('/invoices/:id/mark-paid', async (req, res) => {
  const id = uuidParam(req.params.id, 'Invoice not found');
  const b = z
    .object({
      note: z.string().trim().max(500).optional().default(''),
      paidOn: DateStr,
      notifyClient: z.boolean().optional().default(true),
    })
    .parse(req.body ?? {});
  const inv = await transaction(async (db) => {
    const { rows } = await db.query('SELECT * FROM invoices WHERE id = $1 FOR UPDATE', [id]);
    const inv = rows[0];
    if (!inv) throw notFound('Invoice not found');
    if (inv.status !== 'sent') throw conflict('Only sent, unpaid invoices can be marked as paid');
    const paidAt = b.paidOn ? `${b.paidOn}T12:00:00Z` : new Date().toISOString();
    await db.query(
      `INSERT INTO payments (invoice_id, provider, reference, amount, currency, status, paid_at, note)
       VALUES ($1, 'manual', $2, $3, $4, 'success', $5, $6)`,
      [id, `MANUAL-${inv.number}-${crypto.randomBytes(3).toString('hex')}`, inv.total, inv.currency, paidAt, b.note]
    );
    await db.query(
      `UPDATE invoices SET status = 'paid', paid_at = $2, updated_at = now() WHERE id = $1`,
      [id, paidAt]
    );
    return inv;
  });
  if (b.notifyClient) {
    const people = await query('SELECT name, email FROM users WHERE client_id = $1', [inv.client_id]);
    for (const p of people.rows) {
      await trySendMail({ to: p.email, ...emails.paymentReceipt({ name: p.name, invoice: inv }) });
    }
  }
  res.json({ ok: true });
});

router.post('/invoices/:id/void', async (req, res) => {
  const id = uuidParam(req.params.id, 'Invoice not found');
  const { rows } = await query(
    `UPDATE invoices SET status = 'void', updated_at = now()
     WHERE id = $1 AND status IN ('draft', 'sent') RETURNING id`,
    [id]
  );
  if (!rows[0]) throw conflict('Only draft or unpaid invoices can be voided');
  res.json({ ok: true });
});

export default router;
