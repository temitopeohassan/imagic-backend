// Invoice helpers. `db` is a transaction client.
// items: [{ description, quantity, unitAmount }] with unitAmount in minor units.

function toLines(items) {
  return items.map((it, i) => {
    const quantity = Number(it.quantity ?? 1);
    return {
      description: it.description,
      quantity,
      unitAmount: it.unitAmount,
      amount: Math.round(quantity * it.unitAmount),
      position: i,
    };
  });
}

// Replaces an invoice's line items and returns the new total.
export async function setInvoiceItems(db, invoiceId, items) {
  const lines = toLines(items);
  await db.query('DELETE FROM invoice_items WHERE invoice_id = $1', [invoiceId]);
  for (const l of lines) {
    await db.query(
      `INSERT INTO invoice_items (invoice_id, description, quantity, unit_amount, amount, position)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [invoiceId, l.description, l.quantity, l.unitAmount, l.amount, l.position]
    );
  }
  const total = lines.reduce((sum, l) => sum + l.amount, 0);
  await db.query('UPDATE invoices SET total = $2, updated_at = now() WHERE id = $1', [invoiceId, total]);
  return total;
}

export async function createInvoice(
  db,
  { clientId, projectId = null, currency, status = 'draft', dueDate = null, notes = '', items }
) {
  const { rows } = await db.query(
    `INSERT INTO invoices (number, client_id, project_id, currency, status, due_date, notes)
     VALUES ('IMS-' || to_char(current_date, 'YYYY') || '-' || lpad(nextval('invoice_number_seq')::text, 4, '0'),
             $1, $2, $3, $4, $5, $6)
     RETURNING id, number`,
    [clientId, projectId, currency, status, dueDate, notes]
  );
  await setInvoiceItems(db, rows[0].id, items);
  return rows[0];
}
