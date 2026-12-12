import { query } from '../db.js';
import { readSession, readSessionCookie, clearSessionCookie } from '../lib/auth.js';
import { HttpError } from '../lib/http.js';

// Loads the signed-in user for `app` ('client' or 'admin') into req.user, or
// responds 401. The user's role must match the app.
export function requireSession(app) {
  return async (req, res, next) => {
    const session = readSession(readSessionCookie(req, app));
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
      user.role !== app ||
      !user.password_changed_at ||
      issuedAt < user.password_changed_at.getTime() - 1000
    ) {
      clearSessionCookie(res, app);
      throw new HttpError(401, 'Please sign in');
    }
    req.user = user;
    next();
  };
}
