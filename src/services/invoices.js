// Creates an invoice with line items. `db` is a transaction client.
// items: [{ description, quantity, unitAmount }] with unitAmount in minor units.
export async function createInvoice(
  db,
  { clientId, projectId = null, currency, status = 'draft', dueDate = null, notes = '', items }
) {
  const lines = items.map((it, i) => {
    const quantity = Number(it.quantity ?? 1);
    return {
      description: it.description,
      quantity,
      unitAmount: it.unitAmount,
      amount: Math.round(quantity * it.unitAmount),
      position: i,
    };
  });
  const total = lines.reduce((sum, l) => sum + l.amount, 0);

  const { rows } = await db.query(
    `INSERT INTO invoices (number, client_id, project_id, currency, status, due_date, notes, total)
     VALUES ('IMS-' || to_char(current_date, 'YYYY') || '-' || lpad(nextval('invoice_number_seq')::text, 4, '0'),
             $1, $2, $3, $4, $5, $6, $7)
     RETURNING id, number`,
    [clientId, projectId, currency, status, dueDate, notes, total]
  );
  for (const l of lines) {
    await db.query(
      `INSERT INTO invoice_items (invoice_id, description, quantity, unit_amount, amount, position)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [rows[0].id, l.description, l.quantity, l.unitAmount, l.amount, l.position]
    );
  }
  return rows[0];
}
