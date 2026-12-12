-- Admin app support.

-- Track what happened to each website quote request.
ALTER TABLE quote_requests
  ADD COLUMN status text NOT NULL DEFAULT 'new'
    CHECK (status IN ('new', 'contacted', 'won', 'archived')),
  ADD COLUMN client_id uuid REFERENCES clients (id) ON DELETE SET NULL,
  ADD COLUMN admin_notes text NOT NULL DEFAULT '';

CREATE INDEX quote_requests_created_idx ON quote_requests (created_at DESC);

-- Payments recorded by hand (bank transfer, cash) have a note instead of a Paystack reference.
ALTER TABLE payments ADD COLUMN note text NOT NULL DEFAULT '';

-- When an invoice was last emailed to the client.
ALTER TABLE invoices ADD COLUMN sent_at timestamptz;
