// Loads default services, stage/task templates and client types.
// Safe to re-run: it only adds what's missing. Usage: npm run seed
import { pool, transaction } from '../src/db.js';
import { services, clientTypes } from '../src/data/defaults.js';

async function main() {
  await transaction(async (db) => {
    const added = []; // slugs of services this run created
    let position = -1; // of the previous default service, wherever the admin has moved it
    for (const s of services) {
      let { rows } = await db.query('SELECT id, position FROM services WHERE slug = $1', [s.slug]);
      if (!rows[0]) {
        // Slot it in after the previous default service, keeping the existing order.
        await db.query('UPDATE services SET position = position + 1 WHERE position > $1', [position]);
        ({ rows } = await db.query(
          `INSERT INTO services (slug, name, description, position) VALUES ($1, $2, $3, $4)
           RETURNING id, position`,
          [s.slug, s.name, s.description, position + 1]
        ));
        added.push(s.slug);
      }
      const serviceId = rows[0].id;
      position = rows[0].position;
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
      if (!rows[0]) {
        // Already exists: only link services that are new in this run, so
        // services the admin has unticked stay that way.
        await db.query(
          `INSERT INTO client_type_services (client_type_id, service_id)
           SELECT t.id, s.id FROM client_types t, services s
           WHERE t.slug = $1 AND s.slug = ANY($2)
           ON CONFLICT DO NOTHING`,
          [t.slug, t.services.filter((slug) => added.includes(slug))]
        );
        continue;
      }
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
