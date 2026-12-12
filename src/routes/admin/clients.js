// Admin: clients and their logins.
import { Router } from 'express';
import { z } from 'zod';
import { query, transaction } from '../../db.js';
import { issueToken, inviteLink } from '../../lib/auth.js';
import { notFound } from '../../lib/http.js';
import { sendMail } from '../../lib/mailer.js';
import * as emails from '../../emails/templates.js';
import { conflict, optText, uuidParam } from './util.js';

const router = Router();

const ClientFields = {
  companyName: z.string().trim().min(1, 'Company name is required').max(160),
  clientTypeId: z.number().int().positive().nullish(),
  country: optText(80),
  phone: optText(40),
  notes: z.string().max(5000).optional().default(''),
};

const Contact = z.object({
  name: z.string().trim().min(1, 'Contact name is required').max(120),
  email: z.email('Enter a valid email').max(254),
});

// Emails a client login a fresh set-password link.
async function sendInvite(userId) {
  const { rows } = await query(
    `SELECT u.id, u.name, u.email, c.company_name FROM users u
     JOIN clients c ON c.id = u.client_id WHERE u.id = $1`,
    [userId]
  );
  const u = rows[0];
  const raw = await issueToken(u.id, 'invite');
  await sendMail({
    to: u.email,
    ...emails.invite({ name: u.name, companyName: u.company_name, link: inviteLink(raw, 'client') }),
  });
}

async function emailTaken(db, email, exceptUserId = null) {
  const { rows } = await db.query(
    'SELECT 1 FROM users WHERE lower(email) = lower($1) AND id IS DISTINCT FROM $2::uuid',
    [email, exceptUserId]
  );
  return rows.length > 0;
}

router.get('/clients', async (req, res) => {
  const { rows } = await query(
    `SELECT c.id, c.company_name, c.country, c.created_at, ct.id AS type_id, ct.name AS type_name,
       (SELECT count(*) FROM projects p WHERE p.client_id = c.id
          AND p.status IN ('planning', 'active', 'on_hold')) AS active_projects,
       (SELECT coalesce(json_agg(json_build_object('currency', currency, 'total', t)), '[]')
          FROM (SELECT currency, sum(total)::bigint AS t FROM invoices
                WHERE client_id = c.id AND status = 'sent' GROUP BY currency) x) AS outstanding,
       (SELECT coalesce(json_agg(json_build_object('name', u.name, 'email', u.email) ORDER BY u.created_at), '[]')
          FROM users u WHERE u.client_id = c.id) AS contacts
     FROM clients c LEFT JOIN client_types ct ON ct.id = c.client_type_id
     ORDER BY c.company_name`
  );
  res.json({
    clients: rows.map((c) => ({
      id: c.id,
      companyName: c.company_name,
      country: c.country,
      createdAt: c.created_at,
      type: c.type_id ? { id: c.type_id, name: c.type_name } : null,
      activeProjects: c.active_projects,
      outstanding: c.outstanding,
      contacts: c.contacts,
    })),
  });
});

router.post('/clients', async (req, res) => {
  const body = z
    .object({
      ...ClientFields,
      contact: Contact.nullish(),
      sendInvite: z.boolean().optional().default(true),
      quoteId: z.uuid().nullish(),
    })
    .parse(req.body ?? {});

  const { clientId, userId } = await transaction(async (db) => {
    const c = await db.query(
      `INSERT INTO clients (company_name, client_type_id, country, phone, notes)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [body.companyName, body.clientTypeId ?? null, body.country, body.phone, body.notes]
    );
    const clientId = c.rows[0].id;
    let userId = null;
    if (body.contact) {
      if (await emailTaken(db, body.contact.email)) throw conflict('That email already has a login');
      const u = await db.query(
        `INSERT INTO users (email, name, role, client_id) VALUES ($1, $2, 'client', $3) RETURNING id`,
        [body.contact.email, body.contact.name, clientId]
      );
      userId = u.rows[0].id;
    }
    if (body.quoteId) {
      await db.query(
        `UPDATE quote_requests SET status = 'won', client_id = $2 WHERE id = $1`,
        [body.quoteId, clientId]
      );
    }
    return { clientId, userId };
  });

  if (userId && body.sendInvite) await sendInvite(userId);
  res.status(201).json({ id: clientId });
});

router.get('/clients/:id', async (req, res) => {
  const id = uuidParam(req.params.id, 'Client not found');
  const c = await query(
    `SELECT c.*, ct.name AS type_name FROM clients c
     LEFT JOIN client_types ct ON ct.id = c.client_type_id WHERE c.id = $1`,
    [id]
  );
  if (!c.rows[0]) throw notFound('Client not found');
  const [users, projects, invoices] = await Promise.all([
    query(
      `SELECT u.id, u.name, u.email, u.password_hash IS NOT NULL AS active, u.last_login_at, u.created_at,
              EXISTS (SELECT 1 FROM auth_tokens t WHERE t.user_id = u.id AND t.purpose = 'invite'
                      AND t.used_at IS NULL AND t.expires_at > now()) AS invite_pending
       FROM users u WHERE u.client_id = $1 ORDER BY u.created_at`,
      [id]
    ),
    query(
      `SELECT p.id, p.name, p.status, p.due_date, p.updated_at, s.name AS service_name
       FROM projects p JOIN services s ON s.id = p.service_id
       WHERE p.client_id = $1 ORDER BY p.updated_at DESC`,
      [id]
    ),
    query(
      `SELECT id, number, currency, total, status, issue_date, due_date FROM invoices
       WHERE client_id = $1 ORDER BY issue_date DESC, number DESC`,
      [id]
    ),
  ]);
  const r = c.rows[0];
  res.json({
    id: r.id,
    companyName: r.company_name,
    clientTypeId: r.client_type_id,
    typeName: r.type_name,
    country: r.country,
    phone: r.phone,
    notes: r.notes,
    createdAt: r.created_at,
    users: users.rows.map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      active: u.active,
      invitePending: u.invite_pending,
      lastLoginAt: u.last_login_at,
      createdAt: u.created_at,
    })),
    projects: projects.rows.map((p) => ({
      id: p.id,
      name: p.name,
      status: p.status,
      dueDate: p.due_date,
      updatedAt: p.updated_at,
      serviceName: p.service_name,
    })),
    invoices: invoices.rows.map((i) => ({
      id: i.id,
      number: i.number,
      currency: i.currency,
      total: i.total,
      status: i.status,
      issueDate: i.issue_date,
      dueDate: i.due_date,
    })),
  });
});

router.patch('/clients/:id', async (req, res) => {
  const id = uuidParam(req.params.id, 'Client not found');
  const b = z.object(ClientFields).parse(req.body ?? {});
  const { rowCount } = await query(
    `UPDATE clients SET company_name = $2, client_type_id = $3, country = $4, phone = $5, notes = $6
     WHERE id = $1`,
    [id, b.companyName, b.clientTypeId ?? null, b.country, b.phone, b.notes]
  );
  if (!rowCount) throw notFound('Client not found');
  res.json({ ok: true });
});

router.delete('/clients/:id', async (req, res) => {
  const id = uuidParam(req.params.id, 'Client not found');
  const inv = await query('SELECT 1 FROM invoices WHERE client_id = $1 LIMIT 1', [id]);
  if (inv.rows.length) {
    throw conflict('This client has invoices, so it can’t be deleted. Void the invoices instead.');
  }
  const { rowCount } = await query('DELETE FROM clients WHERE id = $1', [id]);
  if (!rowCount) throw notFound('Client not found');
  res.json({ ok: true });
});

// ---- Client logins ----

router.post('/clients/:id/users', async (req, res) => {
  const clientId = uuidParam(req.params.id, 'Client not found');
  const b = Contact.extend({ sendInvite: z.boolean().optional().default(true) }).parse(req.body ?? {});
  const userId = await transaction(async (db) => {
    const c = await db.query('SELECT 1 FROM clients WHERE id = $1', [clientId]);
    if (!c.rows.length) throw notFound('Client not found');
    if (await emailTaken(db, b.email)) throw conflict('That email already has a login');
    const u = await db.query(
      `INSERT INTO users (email, name, role, client_id) VALUES ($1, $2, 'client', $3) RETURNING id`,
      [b.email, b.name, clientId]
    );
    return u.rows[0].id;
  });
  if (b.sendInvite) await sendInvite(userId);
  res.status(201).json({ id: userId });
});

async function getClientUser(id) {
  const { rows } = await query(
    `SELECT id, password_hash IS NOT NULL AS active FROM users WHERE id = $1 AND role = 'client'`,
    [id]
  );
  if (!rows[0]) throw notFound('Login not found');
  return rows[0];
}

router.patch('/users/:id', async (req, res) => {
  const id = uuidParam(req.params.id, 'Login not found');
  const b = Contact.parse(req.body ?? {});
  await getClientUser(id);
  if (await emailTaken({ query }, b.email, id)) throw conflict('That email already has a login');
  await query('UPDATE users SET name = $2, email = $3 WHERE id = $1', [id, b.name, b.email]);
  res.json({ ok: true });
});

router.post('/users/:id/invite', async (req, res) => {
  const id = uuidParam(req.params.id, 'Login not found');
  const u = await getClientUser(id);
  if (u.active) throw conflict('This person has already set a password. They can use “Forgot password”.');
  await sendInvite(id);
  res.json({ ok: true });
});

router.delete('/users/:id', async (req, res) => {
  const id = uuidParam(req.params.id, 'Login not found');
  await getClientUser(id);
  await query('DELETE FROM users WHERE id = $1', [id]);
  res.json({ ok: true });
});

export default router;
