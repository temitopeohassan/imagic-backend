// /api/admin — everything the admin app uses. Admin sessions only.
import { Router } from 'express';
import { query } from '../../db.js';
import { requireSession } from '../../middleware/auth.js';
import clients from './clients.js';
import projects from './projects.js';
import invoices from './invoices.js';
import settings from './settings.js';
import quotes from './quotes.js';

const router = Router();
router.use(requireSession('admin'));

router.get('/overview', async (req, res) => {
  const [quotes, projects, money, overdue, messages] = await Promise.all([
    query(
      `SELECT id, name, company, service_required, created_at FROM quote_requests
       WHERE status = 'new' ORDER BY created_at DESC LIMIT 5`
    ),
    query(
      `SELECT count(*) FILTER (WHERE status = 'active') AS active,
              count(*) FILTER (WHERE status = 'planning') AS planning,
              count(*) FILTER (WHERE status = 'on_hold') AS on_hold
       FROM projects`
    ),
    query(
      `SELECT currency,
              sum(total) FILTER (WHERE status = 'sent')::bigint AS outstanding,
              sum(total) FILTER (WHERE status = 'paid' AND paid_at >= date_trunc('month', now()))::bigint AS paid_this_month
       FROM invoices GROUP BY currency ORDER BY currency`
    ),
    query(`SELECT count(*) AS n FROM invoices WHERE status = 'sent' AND due_date < current_date`),
    query(
      `SELECT pu.id, pu.body, pu.created_at, p.id AS project_id, p.name AS project_name,
              u.name AS author_name, c.company_name
       FROM project_updates pu
       JOIN users u ON u.id = pu.author_id AND u.role = 'client'
       JOIN projects p ON p.id = pu.project_id
       JOIN clients c ON c.id = p.client_id
       ORDER BY pu.created_at DESC LIMIT 8`
    ),
  ]);
  const newQuotes = await query(`SELECT count(*) AS n FROM quote_requests WHERE status = 'new'`);
  res.json({
    newQuoteCount: newQuotes.rows[0].n,
    newQuotes: quotes.rows.map((q) => ({
      id: q.id, name: q.name, company: q.company, serviceRequired: q.service_required, createdAt: q.created_at,
    })),
    projects: projects.rows[0],
    money: money.rows.map((m) => ({
      currency: m.currency, outstanding: m.outstanding || 0, paidThisMonth: m.paid_this_month || 0,
    })),
    overdueInvoices: overdue.rows[0].n,
    clientMessages: messages.rows.map((m) => ({
      id: m.id, body: m.body, createdAt: m.created_at, projectId: m.project_id,
      projectName: m.project_name, authorName: m.author_name, companyName: m.company_name,
    })),
  });
});

// Options for dropdowns in the admin forms.
router.get('/lookups', async (req, res) => {
  const [clients, services, types, projects] = await Promise.all([
    query('SELECT id, company_name AS name FROM clients ORDER BY company_name'),
    query('SELECT id, name, active FROM services ORDER BY position, id'),
    query('SELECT id, name FROM client_types ORDER BY name'),
    query(
      `SELECT id, name, client_id AS "clientId" FROM projects
       WHERE status <> 'cancelled' ORDER BY updated_at DESC`
    ),
  ]);
  res.json({
    clients: clients.rows,
    services: services.rows,
    clientTypes: types.rows,
    projects: projects.rows,
  });
});

router.use(clients);
router.use(projects);
router.use(invoices);
router.use(settings);
router.use(quotes);

export default router;
