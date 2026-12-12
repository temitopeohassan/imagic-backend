import { query } from '../db.js';

// The signed-in user, their company and the services their client type covers.
// The dashboard uses `services` to decide which sections to show.
export async function getAccount(userId) {
  const { rows } = await query(
    `SELECT u.id, u.email, u.name, u.role,
            c.id AS client_id, c.company_name, c.country,
            ct.slug AS client_type_slug, ct.name AS client_type_name
     FROM users u
     LEFT JOIN clients c ON c.id = u.client_id
     LEFT JOIN client_types ct ON ct.id = c.client_type_id
     WHERE u.id = $1`,
    [userId]
  );
  const r = rows[0];
  if (!r) return null;

  let services = [];
  if (r.client_id) {
    // Services from the client type, plus any service the client already has a
    // project for (so a one-off project outside their type still shows up).
    const s = await query(
      `SELECT DISTINCT s.slug, s.name, s.position
       FROM services s
       WHERE s.active AND (
         s.id IN (SELECT cts.service_id FROM client_type_services cts
                  JOIN clients c ON c.client_type_id = cts.client_type_id
                  WHERE c.id = $1)
         OR s.id IN (SELECT p.service_id FROM projects p WHERE p.client_id = $1)
       )
       ORDER BY s.position`,
      [r.client_id]
    );
    services = s.rows.map(({ slug, name }) => ({ slug, name }));
  }

  return {
    user: { id: r.id, email: r.email, name: r.name, role: r.role },
    client: r.client_id
      ? {
          id: r.client_id,
          companyName: r.company_name,
          country: r.country,
          type: r.client_type_slug ? { slug: r.client_type_slug, name: r.client_type_name } : null,
        }
      : null,
    services,
  };
}
