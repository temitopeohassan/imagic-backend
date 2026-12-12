// Creates a project from its service's stage and task templates.
// Used by scripts now and by the admin later. `db` is a transaction client.
export async function createProjectFromTemplate(
  db,
  { clientId, serviceSlug, name, summary = '', status = 'planning', startDate = null, dueDate = null }
) {
  const svc = await db.query('SELECT id FROM services WHERE slug = $1', [serviceSlug]);
  if (!svc.rows[0]) throw new Error(`Unknown service "${serviceSlug}"`);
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
