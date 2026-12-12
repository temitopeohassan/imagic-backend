// Creates a client company and a login for one of their people, then emails
// them an invite to set a password. Re-running for the same email re-sends
// the invite (until they've set a password). The admin app will replace this.
//
// Usage:
//   npm run invite-client -- --email ada@example.com --name "Ada Obi" \
//     --company "Obi Foods" --type website-ecommerce [--country NG] [--phone ...]
//
// Client types: see `npm run seed` (website-ecommerce, marketing, product-build, full-service).
import { parseArgs } from 'node:util';
import { pool, transaction } from '../src/db.js';
import { issueToken, inviteLink } from '../src/lib/auth.js';
import { sendMail } from '../src/lib/mailer.js';
import * as emails from '../src/emails/templates.js';

const { values: a } = parseArgs({
  options: {
    email: { type: 'string' },
    name: { type: 'string' },
    company: { type: 'string' },
    type: { type: 'string' },
    country: { type: 'string' },
    phone: { type: 'string' },
  },
});

async function main() {
  if (!a.email) throw new Error('--email is required');

  const { user, companyName, raw } = await transaction(async (db) => {
    const found = await db.query(
      `SELECT u.id, u.name, u.email, u.password_hash, c.company_name
       FROM users u LEFT JOIN clients c ON c.id = u.client_id
       WHERE lower(u.email) = lower($1)`,
      [a.email]
    );
    if (found.rows[0]) {
      const u = found.rows[0];
      if (u.password_hash) throw new Error(`${u.email} has already set a password`);
      console.log(`${u.email} already invited; sending a fresh invite`);
      return { user: u, companyName: u.company_name, raw: await issueToken(u.id, 'invite', db) };
    }

    if (!a.name || !a.company || !a.type) throw new Error('--name, --company and --type are required');
    const type = await db.query('SELECT id FROM client_types WHERE slug = $1', [a.type]);
    if (!type.rows[0]) throw new Error(`Unknown client type "${a.type}". Run npm run seed first?`);

    const client = await db.query(
      `INSERT INTO clients (company_name, client_type_id, country, phone) VALUES ($1, $2, $3, $4) RETURNING id`,
      [a.company, type.rows[0].id, a.country ?? null, a.phone ?? null]
    );
    const u = await db.query(
      `INSERT INTO users (email, name, role, client_id) VALUES ($1, $2, 'client', $3)
       RETURNING id, name, email`,
      [a.email, a.name, client.rows[0].id]
    );
    return { user: u.rows[0], companyName: a.company, raw: await issueToken(u.rows[0].id, 'invite', db) };
  });

  const link = inviteLink(raw);
  await sendMail({ to: user.email, ...emails.invite({ name: user.name, companyName, link }) });
  console.log(`Invite sent to ${user.email}`);
}

main()
  .catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
