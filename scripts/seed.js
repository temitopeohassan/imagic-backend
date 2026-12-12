// Loads default services, stage/task templates and client types.
// Safe to re-run: it only adds what's missing. Usage: npm run seed
import { pool, transaction } from '../src/db.js';
import { services, clientTypes } from '../src/data/defaults.js';

async function main() {
  await transaction(async (db) => {
    for (const [i, s] of services.entries()) {
      const { rows } = await db.query(
        `INSERT INTO services (slug, name, description, position) VALUES ($1, $2, $3, $4)
         ON CONFLICT (slug) DO UPDATE SET slug = EXCLUDED.slug -- no-op, so RETURNING gives the id
         RETURNING id`,
        [s.slug, s.name, s.description, i]
      );
      const serviceId = rows[0].id;
      const existing = await db.query(
        'SELECT 1 FROM service_stage_templates WHERE service_id = $1 LIMIT 1',
        [serviceId]
      );
      if (existing.rows.length) continue; // templates already set up (maybe edited)

      for (const [pos, [stageName, tasks]] of Object.entries(s.stages).entries()) {
        const st = await db.query(
          `INSERT INTO service_stage_templates (service_id, name, position) VALUES ($1, $2, $3) RETURNING id`,
          [serviceId, stageName, pos]
        );
        for (const [tpos, title] of tasks.entries()) {
          await db.query(
            `INSERT INTO service_task_templates (stage_template_id, title, position) VALUES ($1, $2, $3)`,
            [st.rows[0].id, title, tpos]
          );
        }
      }
      console.log(`service: ${s.name} (${Object.keys(s.stages).length} stages)`);
    }

    for (const t of clientTypes) {
      const { rows } = await db.query(
        `INSERT INTO client_types (slug, name, description) VALUES ($1, $2, $3)
         ON CONFLICT (slug) DO NOTHING RETURNING id`,
        [t.slug, t.name, t.description]
      );
      if (!rows[0]) continue; // already exists; leave its services alone
      await db.query(
        `INSERT INTO client_type_services (client_type_id, service_id)
         SELECT $1, id FROM services WHERE slug = ANY($2)`,
        [rows[0].id, t.services]
      );
      console.log(`client type: ${t.name}`);
    }
  });
  console.log('seed complete');
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
