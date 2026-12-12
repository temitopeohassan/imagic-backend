// /api/auth — sign in, invites, password resets.
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { query, transaction } from '../db.js';
import {
  MIN_PASSWORD_LENGTH, hashPassword, verifyPassword, setSessionCookie,
  clearSessionCookie, issueToken, consumeToken, resetLink, appOf,
} from '../lib/auth.js';
import { HttpError } from '../lib/http.js';
import { trySendMail } from '../lib/mailer.js';
import { requireSession } from '../middleware/auth.js';
import { getAccount } from '../services/account.js';
import * as emails from '../emails/templates.js';

const router = Router();

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { message: 'Too many attempts. Please wait a few minutes and try again.' },
});

const Email = z.email('Please enter a valid email address').max(254);
const Password = z
  .string()
  .min(MIN_PASSWORD_LENGTH, `Password must be at least ${MIN_PASSWORD_LENGTH} characters`)
  .max(200);

router.post('/login', limiter, async (req, res) => {
  const { email, password } = z
    .object({ email: Email, password: z.string().min(1).max(200) })
    .parse(req.body ?? {});

  const { rows } = await query(
    'SELECT id, role, password_hash FROM users WHERE lower(email) = lower($1)',
    [email]
  );
  const user = rows[0];
  const ok = await verifyPassword(password, user?.password_hash);
  if (!user || !user.password_hash || !ok) {
    throw new HttpError(401, 'Email or password is incorrect');
  }
  // The admin app only accepts admins; the client dashboard only clients.
  if (user.role !== appOf(req)) {
    throw new HttpError(403, user.role === 'admin'
      ? 'This is an admin account. Sign in through the admin app.'
      : 'This account is for the client dashboard.');
  }

  await query('UPDATE users SET last_login_at = now() WHERE id = $1', [user.id]);
  setSessionCookie(res, user);
  res.json(await getAccount(user.id));
});

router.post('/logout', (req, res) => {
  clearSessionCookie(res, appOf(req));
  res.json({ ok: true });
});

router.get('/me', (req, res, next) => requireSession(appOf(req))(req, res, next), async (req, res) => {
  res.json(await getAccount(req.user.id));
});

// Sets the password from an invite or reset link, then signs the user in.
async function setPasswordFromToken(req, res, purposes) {
  const { token, password } = z
    .object({ token: z.string().min(10).max(200), password: Password })
    .parse(req.body ?? {});
  const hash = await hashPassword(password);

  const user = await transaction(async (db) => {
    const userId = await consumeToken(db, token, purposes);
    if (!userId) {
      throw new HttpError(400, 'This link has expired or was already used. Please request a new one.');
    }
    const { rows } = await db.query(
      `UPDATE users SET password_hash = $2, password_changed_at = now(), last_login_at = now()
       WHERE id = $1 RETURNING id, role`,
      [userId, hash]
    );
    return rows[0];
  });

  setSessionCookie(res, user);
  res.json(await getAccount(user.id));
}

router.post('/accept-invite', limiter, (req, res) => setPasswordFromToken(req, res, ['invite']));
router.post('/reset-password', limiter, (req, res) => setPasswordFromToken(req, res, ['reset']));

// Always answers the same way, so it can't be used to find out who has an account.
router.post('/forgot-password', limiter, async (req, res) => {
  const { email } = z.object({ email: Email }).parse(req.body ?? {});
  const { rows } = await query(
    'SELECT id, name, email, role FROM users WHERE lower(email) = lower($1)',
    [email]
  );
  const user = rows[0];
  if (user) {
    const raw = await issueToken(user.id, 'reset');
    await trySendMail({
      to: user.email,
      ...emails.passwordReset({ name: user.name, link: resetLink(raw, user.role) }),
    });
  }
  res.json({ message: 'If that email has an account, a reset link is on its way.' });
});

export default router;
