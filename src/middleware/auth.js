import config from '../config.js';
import { query } from '../db.js';
import { readSession, clearSessionCookie } from '../lib/auth.js';
import { HttpError } from '../lib/http.js';

// Loads the signed-in user into req.user, or responds 401.
export async function requireAuth(req, res, next) {
  const session = readSession(req.cookies?.[config.cookie.name]);
  if (!session) throw new HttpError(401, 'Please sign in');

  const { rows } = await query(
    `SELECT id, email, name, role, client_id, password_changed_at FROM users WHERE id = $1`,
    [session.sub]
  );
  const user = rows[0];
  // Sessions issued before the latest password change are no longer valid.
  const issuedAt = session.iat * 1000;
  if (
    !user ||
    !user.password_changed_at ||
    issuedAt < user.password_changed_at.getTime() - 1000
  ) {
    clearSessionCookie(res);
    throw new HttpError(401, 'Please sign in');
  }
  req.user = user;
  next();
}

export function requireRole(role) {
  return (req, res, next) => {
    if (req.user?.role !== role) throw new HttpError(403, 'Not allowed');
    next();
  };
}
