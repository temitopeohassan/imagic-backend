// Admin: services with their stage/task templates, and client types.
import { Router } from 'express';
import { z } from 'zod';
import { query, transaction } from '../../db.js';
import { notFound } from '../../lib/http.js';
import { conflict, Direction, intParam, moveRow } from './util.js';

const router = Router();

const DEFAULT_STAGES = ['Discovery', 'Design', 'Develop', 'Deploy'];

const slugify = (text) =>
  text.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'item';

// Adds -2, -3, ... until the slug is free in `table`.
async function uniqueSlug(db, table, base, exceptId = null) {
  let slug = base;
  for (let n = 2; ; n++) {
    const { rows } = await db.query(
      `SELECT 1 FROM ${table} WHERE slug = $1 AND id IS DISTINCT FROM $2::int`,
      [slug, exceptId]
    );
    if (!rows.length) return slug;
    slug = `${base}-${n}`;
  }
}

// ---- Services and templates ----

router.get('/services', async (req, res) => {
  const [services, stages, tasks] = await Promise.all([
    query(
      `SELECT s.*, (SELECT count(*) FROM projects p WHERE p.service_id = s.id) AS project_count
       FROM services s ORDER BY s.position, s.id`
    ),
    query('SELECT id, service_id, name FROM service_stage_templates ORDER BY position'),
    query('SELECT id, stage_template_id, title FROM service_task_templates ORDER BY position, id'),
  ]);
  res.json({
    services: services.rows.map((s) => ({
      id: s.id,
      slug: s.slug,
      name: s.name,
      description: s.description,
      active: s.active,
      projectCount: s.project_count,
      stages: stages.rows
        .filter((st) => st.service_id === s.id)
        .map((st) => ({
          id: st.id,
          name: st.name,
          tasks: tasks.rows
            .filter((t) => t.stage_template_id === st.id)
            .map((t) => ({ id: t.id, title: t.title })),
        })),
    })),
  });
});

const ServiceFields = {
  name: z.string().trim().min(1, 'Name is required').max(100),
  description: z.string().trim().max(500).optional().default(''),
};

router.post('/services', async (req, res) => {
  const b = z.object(ServiceFields).parse(req.body ?? {});
  const id = await transaction(async (db) => {
    const slug = await uniqueSlug(db, 'services', slugify(b.name));
    const { rows } = await db.query(
      `INSERT INTO services (slug, name, description, position)
       VALUES ($1, $2, $3, (SELECT coalesce(max(position), -1) + 1 FROM services)) RETURNING id`,
      [slug, b.name, b.description]
    );
    // Start with the studio's four stages; tasks are added in the editor.
    for (const [i, name] of DEFAULT_STAGES.entries()) {
      await db.query(
        'INSERT INTO service_stage_templates (service_id, name, position) VALUES ($1, $2, $3)',
        [rows[0].id, name, i]
      );
    }
    return rows[0].id;
  });
  res.status(201).json({ id });
});

router.patch('/services/:id', async (req, res) => {
  const id = intParam(req.params.id, 'Service not found');
  const b = z.object({ ...ServiceFields, active: z.boolean() }).parse(req.body ?? {});
  const { rowCount } = await query(
    'UPDATE services SET name = $2, description = $3, active = $4 WHERE id = $1',
    [id, b.name, b.description, b.active]
  );
  if (!rowCount) throw notFound('Service not found');
  res.json({ ok: true });
});

router.delete('/services/:id', async (req, res) => {
  const id = intParam(req.params.id, 'Service not found');
  const p = await query('SELECT 1 FROM projects WHERE service_id = $1 LIMIT 1', [id]);
  if (p.rows.length) throw conflict('This service has projects. Turn it off instead of deleting it.');
  const { rowCount } = await query('DELETE FROM services WHERE id = $1', [id]);
  if (!rowCount) throw notFound('Service not found');
  res.json({ ok: true });
});

router.post('/services/:id/move', async (req, res) => {
  const id = intParam(req.params.id, 'Service not found');
  const { direction } = Direction.parse(req.body ?? {});
  await transaction((db) => moveRow(db, 'services', id, direction));
  res.json({ ok: true });
});

const Name = z.object({ name: z.string().trim().min(1, 'Name is required').max(80) });
const Title = z.object({ title: z.string().trim().min(1, 'Title is required').max(200) });

router.post('/services/:id/stages', async (req, res) => {
  const serviceId = intParam(req.params.id, 'Service not found');
  const { name } = Name.parse(req.body ?? {});
  const id = await transaction(async (db) => {
    const s = await db.query('SELECT 1 FROM services WHERE id = $1 FOR UPDATE', [serviceId]);
    if (!s.rows.length) throw notFound('Service not found');
    const { rows } = await db.query(
      `INSERT INTO service_stage_templates (service_id, name, position)
       VALUES ($1, $2, (SELECT coalesce(max(position), -1) + 1 FROM service_stage_templates WHERE service_id = $1))
       RETURNING id`,
      [serviceId, name]
    );
    return rows[0].id;
  });
  res.status(201).json({ id });
});

router.patch('/stage-templates/:id', async (req, res) => {
  const id = intParam(req.params.id, 'Stage not found');
  const { name } = Name.parse(req.body ?? {});
  const { rowCount } = await query('UPDATE service_stage_templates SET name = $2 WHERE id = $1', [id, name]);
  if (!rowCount) throw notFound('Stage not found');
  res.json({ ok: true });
});

router.delete('/stage-templates/:id', async (req, res) => {
  const id = intParam(req.params.id, 'Stage not found');
  const { rowCount } = await query('DELETE FROM service_stage_templates WHERE id = $1', [id]);
  if (!rowCount) throw notFound('Stage not found');
  res.json({ ok: true });
});

router.post('/stage-templates/:id/move', async (req, res) => {
  const id = intParam(req.params.id, 'Stage not found');
  const { direction } = Direction.parse(req.body ?? {});
  await transaction((db) => moveRow(db, 'service_stage_templates', id, direction));
  res.json({ ok: true });
});

router.post('/stage-templates/:id/tasks', async (req, res) => {
  const stageId = intParam(req.params.id, 'Stage not found');
  const { title } = Title.parse(req.body ?? {});
  const s = await query('SELECT 1 FROM service_stage_templates WHERE id = $1', [stageId]);
  if (!s.rows.length) throw notFound('Stage not found');
  const { rows } = await query(
    `INSERT INTO service_task_templates (stage_template_id, title, position)
     VALUES ($1, $2, (SELECT coalesce(max(position), -1) + 1 FROM service_task_templates WHERE stage_template_id = $1))
     RETURNING id`,
    [stageId, title]
  );
  res.status(201).json({ id: rows[0].id });
});

router.patch('/task-templates/:id', async (req, res) => {
  const id = intParam(req.params.id, 'Task not found');
  const { title } = Title.parse(req.body ?? {});
  const { rowCount } = await query('UPDATE service_task_templates SET title = $2 WHERE id = $1', [id, title]);
  if (!rowCount) throw notFound('Task not found');
  res.json({ ok: true });
});

router.delete('/task-templates/:id', async (req, res) => {
  const id = intParam(req.params.id, 'Task not found');
  const { rowCount } = await query('DELETE FROM service_task_templates WHERE id = $1', [id]);
  if (!rowCount) throw notFound('Task not found');
  res.json({ ok: true });
});

router.post('/task-templates/:id/move', async (req, res) => {
  const id = intParam(req.params.id, 'Task not found');
  const { direction } = Direction.parse(req.body ?? {});
  await transaction((db) => moveRow(db, 'service_task_templates', id, direction));
  res.json({ ok: true });
});

// ---- Client types ----

router.get('/client-types', async (req, res) => {
  const { rows } = await query(
    `SELECT ct.*,
       (SELECT coalesce(array_agg(service_id ORDER BY service_id), '{}') FROM client_type_services
         WHERE client_type_id = ct.id) AS service_ids,
       (SELECT count(*) FROM clients c WHERE c.client_type_id = ct.id) AS client_count
     FROM client_types ct ORDER BY ct.name`
  );
  res.json({
    clientTypes: rows.map((t) => ({
      id: t.id,
      slug: t.slug,
      name: t.name,
      description: t.description,
      serviceIds: t.service_ids,
      clientCount: t.client_count,
    })),
  });
});

const TypeFields = z.object({
  name: z.string().trim().min(1, 'Name is required').max(100),
  description: z.string().trim().max(500).optional().default(''),
  serviceIds: z.array(z.number().int().positive()).max(100),
});

async function setTypeServices(db, typeId, serviceIds) {
  await db.query('DELETE FROM client_type_services WHERE client_type_id = $1', [typeId]);
  await db.query(
    `INSERT INTO client_type_services (client_type_id, service_id)
     SELECT $1, id FROM services WHERE id = ANY($2::int[])`,
    [typeId, serviceIds]
  );
}

router.post('/client-types', async (req, res) => {
  const b = TypeFields.parse(req.body ?? {});
  const id = await transaction(async (db) => {
    const slug = await uniqueSlug(db, 'client_types', slugify(b.name));
    const { rows } = await db.query(
      'INSERT INTO client_types (slug, name, description) VALUES ($1, $2, $3) RETURNING id',
      [slug, b.name, b.description]
    );
    await setTypeServices(db, rows[0].id, b.serviceIds);
    return rows[0].id;
  });
  res.status(201).json({ id });
});

router.patch('/client-types/:id', async (req, res) => {
  const id = intParam(req.params.id, 'Client type not found');
  const b = TypeFields.parse(req.body ?? {});
  await transaction(async (db) => {
    const { rowCount } = await db.query(
      'UPDATE client_types SET name = $2, description = $3 WHERE id = $1',
      [id, b.name, b.description]
    );
    if (!rowCount) throw notFound('Client type not found');
    await setTypeServices(db, id, b.serviceIds);
  });
  res.json({ ok: true });
});

// Clients of a deleted type keep their projects; they just have no type.
router.delete('/client-types/:id', async (req, res) => {
  const id = intParam(req.params.id, 'Client type not found');
  const { rowCount } = await query('DELETE FROM client_types WHERE id = $1', [id]);
  if (!rowCount) throw notFound('Client type not found');
  res.json({ ok: true });
});

export default router;
