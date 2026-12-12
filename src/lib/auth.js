import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import config from '../config.js';
import { query } from '../db.js';

export const MIN_PASSWORD_LENGTH = 10;

export function hashPassword(password) {
  return bcrypt.hash(password, 12);
}

// Compared against when the email is unknown, so a login takes the same time
// whether or not the account exists.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 12);

export function verifyPassword(password, hash) {
  return bcrypt.compare(password, hash || DUMMY_HASH);
}

// ---- Session cookie (a signed JWT) ----

// Which app a request is for: the admin app sends ?app=admin to /api/auth.
export const appOf = (req) => (req.query.app === 'admin' ? 'admin' : 'client');
const cookieName = (app) => config.cookie.names[app === 'admin' ? 'admin' : 'client'];
export const readSessionCookie = (req, app) => req.cookies?.[cookieName(app)];

// The cookie is chosen by the user's role, so it belongs to the matching app.
export function setSessionCookie(res, user) {
  const token = jwt.sign({ sub: user.id, role: user.role }, config.jwtSecret, {
    expiresIn: `${config.sessionDays}d`,
  });
  res.cookie(cookieName(user.role), token, {
    httpOnly: true,
    secure: config.cookie.secure,
    sameSite: config.cookie.sameSite,
    domain: config.cookie.domain,
    maxAge: config.sessionDays * 24 * 60 * 60 * 1000,
    path: '/',
  });
}

export function clearSessionCookie(res, app) {
  res.clearCookie(cookieName(app), {
    httpOnly: true,
    secure: config.cookie.secure,
    sameSite: config.cookie.sameSite,
    domain: config.cookie.domain,
    path: '/',
  });
}

// Returns the JWT payload, or null if the token is missing, forged or expired.
export function readSession(token) {
  if (!token) return null;
  try {
    return jwt.verify(token, config.jwtSecret);
  } catch {
    return null;
  }
}

// ---- One-time tokens (invite / password reset) ----

const TOKEN_TTL_HOURS = { invite: 24 * 7, reset: 1 };

const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');

// Creates a token for the user and returns the raw value to put in a link.
// Any earlier unused token for the same purpose stops working.
export async function issueToken(userId, purpose, db = { query }) {
  const raw = crypto.randomBytes(32).toString('base64url');
  await db.query(
    `UPDATE auth_tokens SET used_at = now()
     WHERE user_id = $1 AND purpose = $2 AND used_at IS NULL`,
    [userId, purpose]
  );
  await db.query(
    `INSERT INTO auth_tokens (user_id, purpose, token_hash, expires_at)
     VALUES ($1, $2, $3, now() + make_interval(hours => $4))`,
    [userId, purpose, sha256(raw), TOKEN_TTL_HOURS[purpose]]
  );
  return raw;
}

// Marks a valid token as used and returns its user id, or null if the token is
// unknown, expired or already used. Run inside a transaction.
export async function consumeToken(db, raw, purposes) {
  const { rows } = await db.query(
    `UPDATE auth_tokens SET used_at = now()
     WHERE token_hash = $1 AND purpose = ANY($2) AND used_at IS NULL AND expires_at > now()
     RETURNING user_id`,
    [sha256(raw), purposes]
  );
  return rows[0]?.user_id ?? null;
}

// Links open the app the account belongs to: the admin app for admins, the
// client dashboard for clients.
const appUrl = (role) => (role === 'admin' ? config.adminAppUrl : config.clientAppUrl);
export const inviteLink = (raw, role = 'client') => `${appUrl(role)}/set-password?token=${raw}`;
export const resetLink = (raw, role = 'client') => `${appUrl(role)}/reset-password?token=${raw}`;
