// Creates the admin account and emails a link to set its password.
// Re-running for the same email re-sends the link (until a password is set).
// Usage: npm run create-admin -- --email you@imagicstudio.co --name "Your Name"
import { parseArgs } from 'node:util';
import { pool, transaction } from '../src/db.js';
import { issueToken, inviteLink } from '../src/lib/auth.js';
import { sendMail } from '../src/lib/mailer.js';
import * as emails from '../src/emails/templates.js';

const { values: a } = parseArgs({
  options: { email: { type: 'string' }, name: { type: 'string' } },
});

async function main() {
  if (!a.email) throw new Error('--email is required');
  const { user, raw } = await transaction(async (db) => {
    const found = await db.query(
      'SELECT id, name, email, role, password_hash FROM users WHERE lower(email) = lower($1)',
      [a.email]
    );
    let user = found.rows[0];
    if (user) {
      if (user.role !== 'admin') throw new Error(`${user.email} is a client login`);
      if (user.password_hash) throw new Error(`${user.email} has already set a password; use "Forgot password"`);
    } else {
      if (!a.name) throw new Error('--name is required');
      const ins = await db.query(
        `INSERT INTO users (email, name, role) VALUES ($1, $2, 'admin') RETURNING id, name, email`,
        [a.email, a.name]
      );
      user = ins.rows[0];
    }
    return { user, raw: await issueToken(user.id, 'invite', db) };
  });

  await sendMail({
    to: user.email,
    ...emails.adminInvite({ name: user.name, link: inviteLink(raw, 'admin') }),
  });
  console.log(`Admin set-password link sent to ${user.email}`);
}

main()
  .catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
