// Admin: quote requests from the website form.
import { Router } from 'express';
import { z } from 'zod';
import { query } from '../../db.js';
import { notFound } from '../../lib/http.js';
import { uuidParam } from './util.js';

const router = Router();
const STATUS = z.enum(['new', 'contacted', 'won', 'archived']);

function toQuote(q) {
  return {
    id: q.id,
    name: q.name,
    email: q.email,
    phone: q.phone,
    company: q.company,
    country: q.country,
    industry: q.industry,
    serviceRequired: q.service_required,
    estimatedTurnaround: q.estimated_turnaround,
    budget: q.budget,
    description: q.description,
    status: q.status,
    adminNotes: q.admin_notes,
    clientId: q.client_id,
    emailSent: q.email_sent,
    createdAt: q.created_at,
  };
}

router.get('/quotes', async (req, res) => {
  const status = req.query.status ? STATUS.parse(req.query.status) : null;
  const [list, counts] = await Promise.all([
    query(
      `SELECT * FROM quote_requests ${status ? 'WHERE status = $1' : ''}
       ORDER BY created_at DESC LIMIT 200`,
      status ? [status] : []
    ),
    query('SELECT status, count(*) AS n FROM quote_requests GROUP BY status'),
  ]);
  res.json({
    quotes: list.rows.map(toQuote),
    counts: Object.fromEntries(counts.rows.map((r) => [r.status, r.n])),
  });
});

router.get('/quotes/:id', async (req, res) => {
  const id = uuidParam(req.params.id, 'Quote not found');
  const { rows } = await query('SELECT * FROM quote_requests WHERE id = $1', [id]);
  if (!rows[0]) throw notFound('Quote not found');
  res.json(toQuote(rows[0]));
});

router.patch('/quotes/:id', async (req, res) => {
  const id = uuidParam(req.params.id, 'Quote not found');
  const b = z
    .object({ status: STATUS, adminNotes: z.string().max(5000).optional().default('') })
    .parse(req.body ?? {});
  const { rowCount } = await query(
    'UPDATE quote_requests SET status = $2, admin_notes = $3 WHERE id = $1',
    [id, b.status, b.adminNotes]
  );
  if (!rowCount) throw notFound('Quote not found');
  res.json({ ok: true });
});

router.delete('/quotes/:id', async (req, res) => {
  const id = uuidParam(req.params.id, 'Quote not found');
  const { rowCount } = await query('DELETE FROM quote_requests WHERE id = $1', [id]);
  if (!rowCount) throw notFound('Quote not found');
  res.json({ ok: true });
});

export default router;
