import { z } from 'zod';
import { notFound, HttpError } from '../../lib/http.js';

const Uuid = z.uuid();
export function uuidParam(value, what = 'Not found') {
  const r = Uuid.safeParse(value);
  if (!r.success) throw notFound(what);
  return r.data;
}

export function intParam(value, what = 'Not found') {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw notFound(what);
  return n;
}

// Optional text: trims, and turns '' into null.
export const optText = (max) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null);

export const DateStr = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a YYYY-MM-DD date')
  .nullish()
  .or(z.literal(''))
  .transform((v) => v || null);

export const Direction = z.object({ direction: z.enum(['up', 'down']) });

// Tables whose rows can be reordered, and the column that groups them.
const ORDERED = {
  project_stages: 'project_id',
  project_tasks: 'stage_id',
  service_stage_templates: 'service_id',
  service_task_templates: 'stage_template_id',
  services: null,
};

// Swaps a row's position with its neighbour above or below. Returns false at the edge.
export async function moveRow(db, table, id, direction) {
  if (!(table in ORDERED)) throw new Error(`moveRow: ${table} is not ordered`);
  const scope = ORDERED[table];
  const { rows } = await db.query(
    `SELECT id, position${scope ? `, ${scope} AS scope` : ''} FROM ${table} WHERE id = $1 FOR UPDATE`,
    [id]
  );
  const row = rows[0];
  if (!row) throw notFound();
  const cmp = direction === 'up' ? '<' : '>';
  const order = direction === 'up' ? 'DESC' : 'ASC';
  const params = scope ? [row.position, row.scope] : [row.position];
  const n = await db.query(
    `SELECT id, position FROM ${table}
     WHERE position ${cmp} $1 ${scope ? `AND ${scope} = $2` : ''}
     ORDER BY position ${order} LIMIT 1 FOR UPDATE`,
    params
  );
  const other = n.rows[0];
  if (!other) return false;
  // Park one row on a free position first, since some tables have UNIQUE (scope, position).
  await db.query(`UPDATE ${table} SET position = -1 - position WHERE id = $1`, [row.id]);
  await db.query(`UPDATE ${table} SET position = $2 WHERE id = $1`, [other.id, row.position]);
  await db.query(`UPDATE ${table} SET position = $2 WHERE id = $1`, [row.id, other.position]);
  return true;
}

export const conflict = (message) => new HttpError(409, message);
