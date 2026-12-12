// Adds a sample project and invoices for an existing client login, so the
// dashboard has something to show while the admin app doesn't exist yet.
// Usage: npm run demo-data -- --email ada@example.com
import { parseArgs } from 'node:util';
import { pool, transaction } from '../src/db.js';
import { createProjectFromTemplate } from '../src/services/projects.js';
import { createInvoice } from '../src/services/invoices.js';

const { values: a } = parseArgs({ options: { email: { type: 'string' } } });

async function main() {
  if (!a.email) throw new Error('--email is required');
  await transaction(async (db) => {
    const u = await db.query(
      `SELECT client_id FROM users WHERE lower(email) = lower($1) AND role = 'client'`,
      [a.email]
    );
    const clientId = u.rows[0]?.client_id;
    if (!clientId) throw new Error(`No client login for ${a.email}`);

    const projectId = await createProjectFromTemplate(db, {
      clientId,
      serviceSlug: 'website',
      name: 'Company website redesign',
      summary: 'A faster, mobile-first website with an enquiry form and blog.',
      status: 'active',
      startDate: new Date().toISOString().slice(0, 10),
    });
    // Discovery done, Design in progress.
    await db.query(
      `UPDATE project_stages SET status = CASE position WHEN 0 THEN 'done' WHEN 1 THEN 'in_progress' ELSE 'pending' END
       WHERE project_id = $1`,
      [projectId]
    );
    await db.query(
      `UPDATE project_tasks t SET status = CASE
         WHEN st.position = 0 THEN 'done'
         WHEN st.position = 1 AND t.position = 0 THEN 'done'
         WHEN st.position = 1 AND t.position = 1 THEN 'in_progress'
         ELSE 'todo' END
       FROM project_stages st WHERE st.id = t.stage_id AND st.project_id = $1`,
      [projectId]
    );
    await db.query(
      `INSERT INTO project_updates (project_id, body) VALUES ($1, $2)`,
      [projectId, 'Wireframes are ready for your review. We will walk you through them on Thursday.']
    );

    await createInvoice(db, {
      clientId, projectId, currency: 'NGN', status: 'sent',
      dueDate: new Date(Date.now() + 14 * 864e5).toISOString().slice(0, 10),
      notes: 'Second of three milestone payments.',
      items: [
        { description: 'Design stage: wireframes and visual design', quantity: 1, unitAmount: 450000_00 },
        { description: 'Copywriting (pages)', quantity: 6, unitAmount: 25000_00 },
      ],
    });
    const paid = await createInvoice(db, {
      clientId, projectId, currency: 'USD', status: 'sent',
      notes: 'Deposit.',
      items: [{ description: 'Project deposit', quantity: 1, unitAmount: 500_00 }],
    });
    await db.query(`UPDATE invoices SET status = 'paid', paid_at = now() WHERE id = $1`, [paid.id]);
  });
  console.log(`Demo project and invoices added for ${a.email}`);
}

main()
  .catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
