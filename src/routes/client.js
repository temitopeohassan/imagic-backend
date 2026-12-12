// /api/client — everything a signed-in client sees. Every query is scoped to
// req.user.client_id, so a client can only ever read their own records.
import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import config from '../config.js';
import { query } from '../db.js';
import { HttpError, notFound } from '../lib/http.js';
import { trySendMail } from '../lib/mailer.js';
import { initializeTransaction, verifyTransaction } from '../lib/paystack.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { applyTransaction } from '../services/payments.js';
import * as emails from '../emails/templates.js';

const router = Router();
router.use(requireAuth, requireRole('client'));

const Uuid = z.uuid();
const parseId = (value) => {
  const r = Uuid.safeParse(value);
  if (!r.success) throw notFound();
  return r.data;
};

// Draft invoices are the studio's work in progress and never shown to clients.
const VISIBLE_INVOICE = `status <> 'draft'`;

// ---------------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------------

router.get('/overview', async (req, res) => {
  const clientId = req.user.client_id;
  const [projects, invoices, updates] = await Promise.all([
    listProjects(clientId, { activeOnly: true }),
    query(
      `SELECT id, number, currency, total, status, issue_date, due_date FROM invoices
       WHERE client_id = $1 AND status = 'sent' ORDER BY due_date NULLS LAST, issue_date`,
      [clientId]
    ),
    query(
      `SELECT pu.id, pu.body, pu.created_at, p.id AS project_id, p.name AS project_name,
              u.name AS author_name, u.role AS author_role
       FROM project_updates pu
       JOIN projects p ON p.id = pu.project_id
       LEFT JOIN users u ON u.id = pu.author_id
       WHERE p.client_id = $1
       ORDER BY pu.created_at DESC LIMIT 5`,
      [clientId]
    ),
  ]);
  res.json({
    activeProjects: projects,
    unpaidInvoices: invoices.rows.map(toInvoiceSummary),
    recentUpdates: updates.rows.map((u) => ({
      id: u.id,
      body: u.body,
      createdAt: u.created_at,
      projectId: u.project_id,
      projectName: u.project_name,
      author: { name: u.author_name || 'iMagic Studio', fromStudio: u.author_role !== 'client' },
    })),
  });
});

// ---------------------------------------------------------------------------
// Projects
// ---------------------------------------------------------------------------

async function listProjects(clientId, { activeOnly = false } = {}) {
  const { rows } = await query(
    `SELECT p.id, p.name, p.summary, p.status, p.start_date, p.due_date, p.updated_at,
            s.slug AS service_slug, s.name AS service_name,
            (SELECT count(*) FROM project_tasks t JOIN project_stages st ON st.id = t.stage_id
              WHERE st.project_id = p.id AND t.client_visible) AS task_count,
            (SELECT count(*) FROM project_tasks t JOIN project_stages st ON st.id = t.stage_id
              WHERE st.project_id = p.id AND t.client_visible AND t.status = 'done') AS done_count,
            (SELECT st.name FROM project_stages st WHERE st.project_id = p.id AND st.status <> 'done'
              ORDER BY st.position LIMIT 1) AS current_stage
     FROM projects p
     JOIN services s ON s.id = p.service_id
     WHERE p.client_id = $1
       ${activeOnly ? `AND p.status IN ('planning', 'active', 'on_hold')` : ''}
     ORDER BY CASE p.status WHEN 'active' THEN 0 WHEN 'planning' THEN 1 WHEN 'on_hold' THEN 2 ELSE 3 END,
              p.updated_at DESC`,
    [clientId]
  );
  return rows.map(toProjectSummary);
}

function toProjectSummary(p) {
  return {
    id: p.id,
    name: p.name,
    summary: p.summary,
    status: p.status,
    startDate: p.start_date,
    dueDate: p.due_date,
    updatedAt: p.updated_at,
    service: { slug: p.service_slug, name: p.service_name },
    currentStage: p.status === 'completed' ? null : p.current_stage,
    progress: { done: p.done_count, total: p.task_count },
  };
}

router.get('/projects', async (req, res) => {
  res.json({ projects: await listProjects(req.user.client_id) });
});

async function getOwnProject(clientId, projectId) {
  const { rows } = await query(
    `SELECT p.id, p.name FROM projects p WHERE p.id = $1 AND p.client_id = $2`,
    [projectId, clientId]
  );
  if (!rows[0]) throw notFound('Project not found');
  return rows[0];
}

router.get('/projects/:id', async (req, res) => {
  const clientId = req.user.client_id;
  const id = parseId(req.params.id);
  await getOwnProject(clientId, id);

  const [summary, stages, tasks, updates, invoices] = await Promise.all([
    listProjects(clientId).then((all) => all.find((p) => p.id === id)),
    query(
      `SELECT id, name, position, status FROM project_stages WHERE project_id = $1 ORDER BY position`,
      [id]
    ),
    query(
      `SELECT t.id, t.stage_id, t.title, t.status, t.due_date FROM project_tasks t
       JOIN project_stages st ON st.id = t.stage_id
       WHERE st.project_id = $1 AND t.client_visible
       ORDER BY t.position, t.created_at`,
      [id]
    ),
    query(
      `SELECT pu.id, pu.body, pu.created_at, u.name AS author_name, u.role AS author_role
       FROM project_updates pu LEFT JOIN users u ON u.id = pu.author_id
       WHERE pu.project_id = $1 ORDER BY pu.created_at`,
      [id]
    ),
    query(
      `SELECT id, number, currency, total, status, issue_date, due_date FROM invoices
       WHERE project_id = $1 AND client_id = $2 AND ${VISIBLE_INVOICE} ORDER BY issue_date DESC`,
      [id, clientId]
    ),
  ]);

  res.json({
    ...summary,
    stages: stages.rows.map((s) => ({
      id: s.id,
      name: s.name,
      status: s.status,
      tasks: tasks.rows
        .filter((t) => t.stage_id === s.id)
        .map((t) => ({ id: t.id, title: t.title, status: t.status, dueDate: t.due_date })),
    })),
    updates: updates.rows.map((u) => ({
      id: u.id,
      body: u.body,
      createdAt: u.created_at,
      author: { name: u.author_name || 'iMagic Studio', fromStudio: u.author_role !== 'client' },
    })),
    invoices: invoices.rows.map(toInvoiceSummary),
  });
});

// A client message on a project. The studio is notified by email.
router.post('/projects/:id/updates', async (req, res) => {
  const id = parseId(req.params.id);
  const { body } = z
    .object({ body: z.string().trim().min(1, 'Please write a message').max(5000) })
    .parse(req.body ?? {});
  const project = await getOwnProject(req.user.client_id, id);

  const { rows } = await query(
    `INSERT INTO project_updates (project_id, author_id, body) VALUES ($1, $2, $3)
     RETURNING id, body, created_at`,
    [id, req.user.id, body]
  );
  await query('UPDATE projects SET updated_at = now() WHERE id = $1', [id]);

  const company = await query('SELECT company_name FROM clients WHERE id = $1', [req.user.client_id]);
  await trySendMail({
    to: config.mail.studioInbox,
    replyTo: req.user.email,
    ...emails.clientMessageToStudio({
      companyName: company.rows[0]?.company_name || 'Client',
      authorName: req.user.name,
      projectName: project.name,
      projectId: id,
      body,
    }),
  });

  const u = rows[0];
  res.status(201).json({
    id: u.id,
    body: u.body,
    createdAt: u.created_at,
    author: { name: req.user.name, fromStudio: false },
  });
});

// ---------------------------------------------------------------------------
// Invoices
// ---------------------------------------------------------------------------

function toInvoiceSummary(i) {
  return {
    id: i.id,
    number: i.number,
    currency: i.currency,
    total: i.total,
    status: i.status,
    issueDate: i.issue_date,
    dueDate: i.due_date,
    paidAt: i.paid_at ?? null,
    projectName: i.project_name ?? undefined,
  };
}

router.get('/invoices', async (req, res) => {
  const { rows } = await query(
    `SELECT i.id, i.number, i.currency, i.total, i.status, i.issue_date, i.due_date, i.paid_at,
            p.name AS project_name
     FROM invoices i LEFT JOIN projects p ON p.id = i.project_id
     WHERE i.client_id = $1 AND i.${VISIBLE_INVOICE}
     ORDER BY CASE i.status WHEN 'sent' THEN 0 ELSE 1 END, i.issue_date DESC`,
    [req.user.client_id]
  );
  res.json({ invoices: rows.map(toInvoiceSummary) });
});

async function getOwnInvoice(clientId, invoiceId) {
  const { rows } = await query(
    `SELECT i.*, p.name AS project_name FROM invoices i
     LEFT JOIN projects p ON p.id = i.project_id
     WHERE i.id = $1 AND i.client_id = $2 AND i.${VISIBLE_INVOICE}`,
    [invoiceId, clientId]
  );
  if (!rows[0]) throw notFound('Invoice not found');
  return rows[0];
}

router.get('/invoices/:id', async (req, res) => {
  const clientId = req.user.client_id;
  const id = parseId(req.params.id);
  const invoice = await getOwnInvoice(clientId, id);
  const [items, client] = await Promise.all([
    query(
      `SELECT id, description, quantity, unit_amount, amount FROM invoice_items
       WHERE invoice_id = $1 ORDER BY position`,
      [id]
    ),
    query('SELECT company_name, country, phone FROM clients WHERE id = $1', [clientId]),
  ]);
  res.json({
    ...toInvoiceSummary(invoice),
    notes: invoice.notes,
    billedTo: { companyName: client.rows[0].company_name, country: client.rows[0].country },
    items: items.rows.map((it) => ({
      id: it.id,
      description: it.description,
      quantity: Number(it.quantity),
      unitAmount: it.unit_amount,
      amount: it.amount,
    })),
    canPay: invoice.status === 'sent' && invoice.total > 0,
  });
});

// Starts a Paystack payment and returns the URL to send the browser to.
router.post('/invoices/:id/pay', async (req, res) => {
  const id = parseId(req.params.id);
  const invoice = await getOwnInvoice(req.user.client_id, id);
  if (invoice.status !== 'sent' || invoice.total <= 0) {
    throw new HttpError(409, 'This invoice is not open for payment');
  }

  const reference = `${invoice.number}-${crypto.randomBytes(4).toString('hex')}`;
  await query(
    `INSERT INTO payments (invoice_id, reference, amount, currency) VALUES ($1, $2, $3, $4)`,
    [id, reference, invoice.total, invoice.currency]
  );
  let tx;
  try {
    tx = await initializeTransaction({
      email: req.user.email,
      amount: invoice.total,
      currency: invoice.currency,
      reference,
      callbackUrl: `${config.clientAppUrl}/invoices/${id}`,
      metadata: { invoice_id: id, invoice_number: invoice.number, client_id: req.user.client_id },
    });
  } catch (err) {
    await query(`UPDATE payments SET status = 'failed', updated_at = now() WHERE reference = $1`, [reference]);
    throw err;
  }
  res.json({ authorizationUrl: tx.authorization_url, reference });
});

// Called by the dashboard when Paystack redirects back with ?reference=...
// The webhook records the same result; whichever arrives first wins.
router.post('/invoices/:id/verify', async (req, res) => {
  const id = parseId(req.params.id);
  const { reference } = z.object({ reference: z.string().min(1).max(100) }).parse(req.body ?? {});
  await getOwnInvoice(req.user.client_id, id);

  const { rows } = await query(
    'SELECT status FROM payments WHERE reference = $1 AND invoice_id = $2',
    [reference, id]
  );
  if (!rows[0]) throw notFound('Payment not found');

  const status =
    rows[0].status === 'success' ? 'success' : await applyTransaction(await verifyTransaction(reference));
  res.json({ status });
});

export default router;
