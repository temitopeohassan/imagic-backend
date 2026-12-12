-- Initial schema for imagic-backend.
-- Money is stored in minor units (kobo for NGN, cents for USD) as bigint.

-- ---------------------------------------------------------------------------
-- Configuration (edited from the admin later; defaults come from `npm run seed`)
-- ---------------------------------------------------------------------------

-- The studio's disciplines (website, mobile apps, blockchain, ...).
CREATE TABLE services (
  id          serial PRIMARY KEY,
  slug        text NOT NULL UNIQUE,
  name        text NOT NULL,
  description text NOT NULL DEFAULT '',
  position    integer NOT NULL DEFAULT 0,
  active      boolean NOT NULL DEFAULT true
);

-- The stages a project for a service goes through (Discovery, Design, ...).
CREATE TABLE service_stage_templates (
  id         serial PRIMARY KEY,
  service_id integer NOT NULL REFERENCES services (id) ON DELETE CASCADE,
  name       text NOT NULL,
  position   integer NOT NULL,
  UNIQUE (service_id, position)
);

-- The default tasks inside each stage template.
CREATE TABLE service_task_templates (
  id                serial PRIMARY KEY,
  stage_template_id integer NOT NULL REFERENCES service_stage_templates (id) ON DELETE CASCADE,
  title             text NOT NULL,
  position          integer NOT NULL
);

-- Kinds of client. A type decides which services (and so which project
-- templates and dashboard sections) a client gets.
CREATE TABLE client_types (
  id          serial PRIMARY KEY,
  slug        text NOT NULL UNIQUE,
  name        text NOT NULL,
  description text NOT NULL DEFAULT ''
);

CREATE TABLE client_type_services (
  client_type_id integer NOT NULL REFERENCES client_types (id) ON DELETE CASCADE,
  service_id     integer NOT NULL REFERENCES services (id) ON DELETE CASCADE,
  PRIMARY KEY (client_type_id, service_id)
);

-- ---------------------------------------------------------------------------
-- Clients and accounts
-- ---------------------------------------------------------------------------

CREATE TABLE clients (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_name   text NOT NULL,
  client_type_id integer REFERENCES client_types (id) ON DELETE SET NULL,
  country        text,
  phone          text,
  notes          text NOT NULL DEFAULT '',
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email               text NOT NULL,
  name                text NOT NULL,
  role                text NOT NULL CHECK (role IN ('client', 'admin')),
  client_id           uuid REFERENCES clients (id) ON DELETE CASCADE,
  password_hash       text,
  password_changed_at timestamptz,
  last_login_at       timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  CHECK (role = 'admin' OR client_id IS NOT NULL)
);

CREATE UNIQUE INDEX users_email_key ON users (lower(email));

-- One-time tokens for invites and password resets. Only a SHA-256 hash of the
-- token is stored; the raw token only ever exists in the emailed link.
CREATE TABLE auth_tokens (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  purpose    text NOT NULL CHECK (purpose IN ('invite', 'reset')),
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  used_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Project management
-- ---------------------------------------------------------------------------

CREATE TABLE projects (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id  uuid NOT NULL REFERENCES clients (id) ON DELETE CASCADE,
  service_id integer NOT NULL REFERENCES services (id),
  name       text NOT NULL,
  summary    text NOT NULL DEFAULT '',
  status     text NOT NULL DEFAULT 'planning'
             CHECK (status IN ('planning', 'active', 'on_hold', 'completed', 'cancelled')),
  start_date date,
  due_date   date,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX projects_client_idx ON projects (client_id);

CREATE TABLE project_stages (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  name       text NOT NULL,
  position   integer NOT NULL,
  status     text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_progress', 'done')),
  UNIQUE (project_id, position)
);

CREATE TABLE project_tasks (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  stage_id       uuid NOT NULL REFERENCES project_stages (id) ON DELETE CASCADE,
  title          text NOT NULL,
  status         text NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'in_progress', 'done')),
  due_date       date,
  position       integer NOT NULL,
  client_visible boolean NOT NULL DEFAULT true,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX project_tasks_stage_idx ON project_tasks (stage_id);

-- Messages on a project, from the studio or the client.
CREATE TABLE project_updates (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  author_id  uuid REFERENCES users (id) ON DELETE SET NULL,
  body       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX project_updates_project_idx ON project_updates (project_id, created_at);

-- ---------------------------------------------------------------------------
-- Invoicing and payments
-- ---------------------------------------------------------------------------

CREATE SEQUENCE invoice_number_seq;

CREATE TABLE invoices (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number     text NOT NULL UNIQUE,
  client_id  uuid NOT NULL REFERENCES clients (id) ON DELETE RESTRICT,
  project_id uuid REFERENCES projects (id) ON DELETE SET NULL,
  currency   text NOT NULL CHECK (currency IN ('NGN', 'USD')),
  status     text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sent', 'paid', 'void')),
  issue_date date NOT NULL DEFAULT current_date,
  due_date   date,
  notes      text NOT NULL DEFAULT '',
  total      bigint NOT NULL DEFAULT 0 CHECK (total >= 0),
  paid_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX invoices_client_idx ON invoices (client_id);

CREATE TABLE invoice_items (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id  uuid NOT NULL REFERENCES invoices (id) ON DELETE CASCADE,
  description text NOT NULL,
  quantity    numeric(10, 2) NOT NULL DEFAULT 1 CHECK (quantity > 0),
  unit_amount bigint NOT NULL CHECK (unit_amount >= 0),
  amount      bigint NOT NULL CHECK (amount >= 0),
  position    integer NOT NULL
);

-- One row per Paystack transaction attempt.
CREATE TABLE payments (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid NOT NULL REFERENCES invoices (id) ON DELETE RESTRICT,
  provider   text NOT NULL DEFAULT 'paystack',
  reference  text NOT NULL UNIQUE,
  amount     bigint NOT NULL,
  currency   text NOT NULL,
  status     text NOT NULL DEFAULT 'pending'
             CHECK (status IN ('pending', 'success', 'failed', 'abandoned')),
  paid_at    timestamptz,
  raw        jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX payments_invoice_idx ON payments (invoice_id);

-- ---------------------------------------------------------------------------
-- Website form submissions
-- ---------------------------------------------------------------------------

CREATE TABLE quote_requests (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name                 text NOT NULL,
  email                text NOT NULL,
  phone                text NOT NULL,
  company              text NOT NULL,
  country              text,
  industry             text,
  service_required     text,
  estimated_turnaround text,
  budget               text,
  description          text,
  ip                   text,
  user_agent           text,
  email_sent           boolean NOT NULL DEFAULT false,
  created_at           timestamptz NOT NULL DEFAULT now()
);
