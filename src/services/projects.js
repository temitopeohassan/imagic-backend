import { HttpError } from '../lib/http.js';

// Creates a project from its service's stage and task templates.
// Used by the admin and the demo-data script. `db` is a transaction client.
export async function createProjectFromTemplate(
  db,
  { clientId, serviceId: serviceIdIn, serviceSlug, name, summary = '', status = 'planning', startDate = null, dueDate = null }
) {
  const svc = serviceIdIn
    ? await db.query('SELECT id FROM services WHERE id = $1', [serviceIdIn])
    : await db.query('SELECT id FROM services WHERE slug = $1', [serviceSlug]);
  if (!svc.rows[0]) throw new HttpError(400, `Unknown service "${serviceIdIn ?? serviceSlug}"`);
  const serviceId = svc.rows[0].id;

  const { rows } = await db.query(
    `INSERT INTO projects (client_id, service_id, name, summary, status, start_date, due_date)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [clientId, serviceId, name, summary, status, startDate, dueDate]
  );
  const projectId = rows[0].id;

  const stages = await db.query(
    'SELECT id, name, position FROM service_stage_templates WHERE service_id = $1 ORDER BY position',
    [serviceId]
  );
  for (const stage of stages.rows) {
    const st = await db.query(
      `INSERT INTO project_stages (project_id, name, position) VALUES ($1, $2, $3) RETURNING id`,
      [projectId, stage.name, stage.position]
    );
    await db.query(
      `INSERT INTO project_tasks (stage_id, title, position)
       SELECT $1, title, position FROM service_task_templates
       WHERE stage_template_id = $2 ORDER BY position`,
      [st.rows[0].id, stage.id]
    );
  }
  return projectId;
}

// Sets a stage's status from its tasks: all done -> done, any started -> in progress.
export async function syncStageStatus(db, stageId) {
  await db.query(
    `UPDATE project_stages st SET status = CASE
       WHEN t.total > 0 AND t.done = t.total THEN 'done'
       WHEN t.done > 0 OR t.started > 0 THEN 'in_progress'
       ELSE 'pending' END
     FROM (SELECT count(*) AS total,
                  count(*) FILTER (WHERE status = 'done') AS done,
                  count(*) FILTER (WHERE status = 'in_progress') AS started
           FROM project_tasks WHERE stage_id = $1) t
     WHERE st.id = $1`,
    [stageId]
  );
}

export function touchProject(db, projectId) {
  return db.query('UPDATE projects SET updated_at = now() WHERE id = $1', [projectId]);
}
