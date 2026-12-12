// Admin: projects, their stages and tasks, and messages.
import { Router } from 'express';
import { z } from 'zod';
import { query, transaction } from '../../db.js';
import { notFound } from '../../lib/http.js';
import { trySendMail } from '../../lib/mailer.js';
import { createProjectFromTemplate, syncStageStatus, touchProject } from '../../services/projects.js';
import * as emails from '../../emails/templates.js';
import { DateStr, Direction, moveRow, uuidParam } from './util.js';

const router = Router();

const STATUS = z.enum(['planning', 'active', 'on_hold', 'completed', 'cancelled']);
const TASK_STATUS = z.enum(['todo', 'in_progress', 'done']);

const ProjectFields = {
  name: z.string().trim().min(1, 'Project name is required').max(160),
  summary: z.string().trim().max(2000).optional().default(''),
  status: STATUS.optional().default('planning'),
  startDate: DateStr,
  dueDate: DateStr,
};

router.get('/projects', async (req, res) => {
  const params = [];
  const where = [];
  if (req.query.clientId) {
    params.push(uuidParam(req.query.clientId));
    where.push(`p.client_id = $${params.length}`);
  }
  if (req.query.status === 'open') where.push(`p.status IN ('planning', 'active', 'on_hold')`);
  else if (req.query.status) {
    params.push(STATUS.parse(req.query.status));
    where.push(`p.status = $${params.length}`);
  }
  const { rows } = await query(
    `SELECT p.id, p.name, p.status, p.start_date, p.due_date, p.updated_at,
            c.id AS client_id, c.company_name, s.name AS service_name,
            (SELECT count(*) FROM project_tasks t JOIN project_stages st ON st.id = t.stage_id
              WHERE st.project_id = p.id) AS task_count,
            (SELECT count(*) FROM project_tasks t JOIN project_stages st ON st.id = t.stage_id
              WHERE st.project_id = p.id AND t.status = 'done') AS done_count,
            (SELECT st.name FROM project_stages st WHERE st.project_id = p.id AND st.status <> 'done'
              ORDER BY st.position LIMIT 1) AS current_stage
     FROM projects p
     JOIN clients c ON c.id = p.client_id
     JOIN services s ON s.id = p.service_id
     ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
     ORDER BY CASE p.status WHEN 'active' THEN 0 WHEN 'planning' THEN 1 WHEN 'on_hold' THEN 2 ELSE 3 END,
              p.updated_at DESC`,
    params
  );
  res.json({
    projects: rows.map((p) => ({
      id: p.id,
      name: p.name,
      status: p.status,
      startDate: p.start_date,
      dueDate: p.due_date,
      updatedAt: p.updated_at,
      client: { id: p.client_id, companyName: p.company_name },
      serviceName: p.service_name,
      currentStage: p.status === 'completed' ? null : p.current_stage,
      progress: { done: p.done_count, total: p.task_count },
    })),
  });
});

router.post('/projects', async (req, res) => {
  const b = z
    .object({ clientId: z.uuid(), serviceId: z.number().int().positive(), ...ProjectFields })
    .parse(req.body ?? {});
  const id = await transaction(async (db) => {
    const c = await db.query('SELECT 1 FROM clients WHERE id = $1', [b.clientId]);
    if (!c.rows.length) throw notFound('Client not found');
    return createProjectFromTemplate(db, b);
  });
  res.status(201).json({ id });
});

router.get('/projects/:id', async (req, res) => {
  const id = uuidParam(req.params.id, 'Project not found');
  const p = await query(
    `SELECT p.*, c.company_name, s.name AS service_name FROM projects p
     JOIN clients c ON c.id = p.client_id JOIN services s ON s.id = p.service_id
     WHERE p.id = $1`,
    [id]
  );
  if (!p.rows[0]) throw notFound('Project not found');
  const [stages, tasks, updates, invoices] = await Promise.all([
    query('SELECT id, name, status FROM project_stages WHERE project_id = $1 ORDER BY position', [id]),
    query(
      `SELECT t.id, t.stage_id, t.title, t.status, t.due_date, t.client_visible
       FROM project_tasks t JOIN project_stages st ON st.id = t.stage_id
       WHERE st.project_id = $1 ORDER BY t.position, t.created_at`,
      [id]
    ),
    query(
      `SELECT pu.id, pu.body, pu.created_at, u.name AS author_name, u.role AS author_role
       FROM project_updates pu LEFT JOIN users u ON u.id = pu.author_id
       WHERE pu.project_id = $1 ORDER BY pu.created_at`,
      [id]
    ),
    query(
      `SELECT id, number, currency, total, status, issue_date, due_date FROM invoices
       WHERE project_id = $1 ORDER BY issue_date DESC`,
      [id]
    ),
  ]);
  const r = p.rows[0];
  res.json({
    id: r.id,
    name: r.name,
    summary: r.summary,
    status: r.status,
    startDate: r.start_date,
    dueDate: r.due_date,
    updatedAt: r.updated_at,
    client: { id: r.client_id, companyName: r.company_name },
    service: { id: r.service_id, name: r.service_name },
    stages: stages.rows.map((s) => ({
      ...s,
      tasks: tasks.rows
        .filter((t) => t.stage_id === s.id)
        .map((t) => ({
          id: t.id,
          title: t.title,
          status: t.status,
          dueDate: t.due_date,
          clientVisible: t.client_visible,
        })),
    })),
    updates: updates.rows.map((u) => ({
      id: u.id,
      body: u.body,
      createdAt: u.created_at,
      author: { name: u.author_name || 'iMagic Studio', fromStudio: u.author_role !== 'client' },
    })),
    invoices: invoices.rows.map((i) => ({
      id: i.id,
      number: i.number,
      currency: i.currency,
      total: i.total,
      status: i.status,
      issueDate: i.issue_date,
      dueDate: i.due_date,
    })),
  });
});

router.patch('/projects/:id', async (req, res) => {
  const id = uuidParam(req.params.id, 'Project not found');
  const b = z.object(ProjectFields).parse(req.body ?? {});
  const { rowCount } = await query(
    `UPDATE projects SET name = $2, summary = $3, status = $4, start_date = $5, due_date = $6,
       updated_at = now() WHERE id = $1`,
    [id, b.name, b.summary, b.status, b.startDate, b.dueDate]
  );
  if (!rowCount) throw notFound('Project not found');
  res.json({ ok: true });
});

router.delete('/projects/:id', async (req, res) => {
  const id = uuidParam(req.params.id, 'Project not found');
  const { rowCount } = await query('DELETE FROM projects WHERE id = $1', [id]);
  if (!rowCount) throw notFound('Project not found');
  res.json({ ok: true });
});

// ---- Stages ----

const StageName = z.object({ name: z.string().trim().min(1, 'Stage name is required').max(80) });

router.post('/projects/:id/stages', async (req, res) => {
  const id = uuidParam(req.params.id, 'Project not found');
  const { name } = StageName.parse(req.body ?? {});
  const stageId = await transaction(async (db) => {
    const p = await db.query('SELECT 1 FROM projects WHERE id = $1 FOR UPDATE', [id]);
    if (!p.rows.length) throw notFound('Project not found');
    const { rows } = await db.query(
      `INSERT INTO project_stages (project_id, name, position)
       VALUES ($1, $2, (SELECT coalesce(max(position), -1) + 1 FROM project_stages WHERE project_id = $1))
       RETURNING id`,
      [id, name]
    );
    await touchProject(db, id);
    return rows[0].id;
  });
  res.status(201).json({ id: stageId });
});

router.patch('/stages/:id', async (req, res) => {
  const id = uuidParam(req.params.id, 'Stage not found');
  const b = StageName.extend({ status: z.enum(['pending', 'in_progress', 'done']) }).parse(req.body ?? {});
  const { rows } = await query(
    'UPDATE project_stages SET name = $2, status = $3 WHERE id = $1 RETURNING project_id',
    [id, b.name, b.status]
  );
  if (!rows[0]) throw notFound('Stage not found');
  await touchProject({ query }, rows[0].project_id);
  res.json({ ok: true });
});

router.delete('/stages/:id', async (req, res) => {
  const id = uuidParam(req.params.id, 'Stage not found');
  const { rows } = await query('DELETE FROM project_stages WHERE id = $1 RETURNING project_id', [id]);
  if (!rows[0]) throw notFound('Stage not found');
  await touchProject({ query }, rows[0].project_id);
  res.json({ ok: true });
});

router.post('/stages/:id/move', async (req, res) => {
  const id = uuidParam(req.params.id, 'Stage not found');
  const { direction } = Direction.parse(req.body ?? {});
  await transaction((db) => moveRow(db, 'project_stages', id, direction));
  res.json({ ok: true });
});

// ---- Tasks ----

const TaskFields = {
  title: z.string().trim().min(1, 'Task title is required').max(200),
  dueDate: DateStr,
  clientVisible: z.boolean().optional().default(true),
};

async function stageProject(db, stageId) {
  const { rows } = await db.query('SELECT project_id FROM project_stages WHERE id = $1', [stageId]);
  if (!rows[0]) throw notFound('Stage not found');
  return rows[0].project_id;
}

router.post('/stages/:id/tasks', async (req, res) => {
  const stageId = uuidParam(req.params.id, 'Stage not found');
  const b = z.object(TaskFields).parse(req.body ?? {});
  const taskId = await transaction(async (db) => {
    const projectId = await stageProject(db, stageId);
    const { rows } = await db.query(
      `INSERT INTO project_tasks (stage_id, title, due_date, client_visible, position)
       VALUES ($1, $2, $3, $4, (SELECT coalesce(max(position), -1) + 1 FROM project_tasks WHERE stage_id = $1))
       RETURNING id`,
      [stageId, b.title, b.dueDate, b.clientVisible]
    );
    await syncStageStatus(db, stageId);
    await touchProject(db, projectId);
    return rows[0].id;
  });
  res.status(201).json({ id: taskId });
});

router.patch('/tasks/:id', async (req, res) => {
  const id = uuidParam(req.params.id, 'Task not found');
  const b = z.object({ ...TaskFields, status: TASK_STATUS }).parse(req.body ?? {});
  await transaction(async (db) => {
    const { rows } = await db.query(
      `UPDATE project_tasks SET title = $2, status = $3, due_date = $4, client_visible = $5
       WHERE id = $1 RETURNING stage_id`,
      [id, b.title, b.status, b.dueDate, b.clientVisible]
    );
    if (!rows[0]) throw notFound('Task not found');
    await syncStageStatus(db, rows[0].stage_id);
    await touchProject(db, await stageProject(db, rows[0].stage_id));
  });
  res.json({ ok: true });
});

router.delete('/tasks/:id', async (req, res) => {
  const id = uuidParam(req.params.id, 'Task not found');
  await transaction(async (db) => {
    const { rows } = await db.query('DELETE FROM project_tasks WHERE id = $1 RETURNING stage_id', [id]);
    if (!rows[0]) throw notFound('Task not found');
    await syncStageStatus(db, rows[0].stage_id);
    await touchProject(db, await stageProject(db, rows[0].stage_id));
  });
  res.json({ ok: true });
});

router.post('/tasks/:id/move', async (req, res) => {
  const id = uuidParam(req.params.id, 'Task not found');
  const { direction } = Direction.parse(req.body ?? {});
  await transaction((db) => moveRow(db, 'project_tasks', id, direction));
  res.json({ ok: true });
});

// ---- Messages ----

router.post('/projects/:id/updates', async (req, res) => {
  const id = uuidParam(req.params.id, 'Project not found');
  const b = z
    .object({
      body: z.string().trim().min(1, 'Please write a message').max(5000),
      notifyClient: z.boolean().optional().default(true),
    })
    .parse(req.body ?? {});
  const p = await query('SELECT id, name, client_id FROM projects WHERE id = $1', [id]);
  if (!p.rows[0]) throw notFound('Project not found');

  const { rows } = await query(
    `INSERT INTO project_updates (project_id, author_id, body) VALUES ($1, $2, $3)
     RETURNING id, body, created_at`,
    [id, req.user.id, b.body]
  );
  await touchProject({ query }, id);

  if (b.notifyClient) {
    const people = await query(
      `SELECT name, email FROM users WHERE client_id = $1 AND password_hash IS NOT NULL`,
      [p.rows[0].client_id]
    );
    for (const person of people.rows) {
      await trySendMail({
        to: person.email,
        ...emails.studioMessageToClient({
          name: person.name, projectName: p.rows[0].name, projectId: id, body: b.body,
        }),
      });
    }
  }
  const u = rows[0];
  res.status(201).json({
    id: u.id,
    body: u.body,
    createdAt: u.created_at,
    author: { name: req.user.name, fromStudio: true },
  });
});

router.delete('/updates/:id', async (req, res) => {
  const id = uuidParam(req.params.id, 'Message not found');
  const { rowCount } = await query('DELETE FROM project_updates WHERE id = $1', [id]);
  if (!rowCount) throw notFound('Message not found');
  res.json({ ok: true });
});

export default router;
