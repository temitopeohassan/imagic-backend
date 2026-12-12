# imagic-backend

API for iMagic Studio: the website's quote form, and the client dashboard
([imagic-clients](https://github.com/temitopeohassan/imagic-clients)): sign-in,
projects and invoices paid through Paystack. Node + Express + PostgreSQL. Email goes
through Gmail SMTP.

## Setup

Requires Node 22+ and a PostgreSQL 13+ database.

```bash
npm install
cp .env.example .env      # then fill in DATABASE_URL and JWT_SECRET at least
npm run migrate           # create / update tables
npm run seed              # default services, project templates and client types
npm run dev               # http://localhost:5000, restarts on changes
```

Without Gmail credentials, emails are printed to the console instead of sent.

## Scripts

| Script | What it does |
| --- | --- |
| `npm start` | Run the server (production). |
| `npm run dev` | Run with auto-restart. |
| `npm run migrate` | Apply new files in `migrations/`, in order. Run on every deploy. |
| `npm run seed` | Add default services, stage/task templates and client types. Only adds what's missing. |
| `npm run invite-client -- --email ... --name ... --company ... --type ...` | Create a client and email them an invite. Stand-in until the admin app exists. |
| `npm run demo-data -- --email ...` | Give a client a sample project and invoices, for testing the dashboard. |

## API

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/health` | Checks the database connection. |
| POST | `/api/quote` | Website quote form. Saves the request, emails the studio and the sender. Rate-limited. |
| POST | `/api/auth/login` | `{ email, password }`. Sets the session cookie. |
| POST | `/api/auth/logout` | |
| GET | `/api/auth/me` | Signed-in user, their company, and the services their client type covers. |
| POST | `/api/auth/accept-invite` | `{ token, password }` from the invite email. |
| POST | `/api/auth/forgot-password` | `{ email }`. Emails a reset link (1 hour). |
| POST | `/api/auth/reset-password` | `{ token, password }`. Signs out other sessions. |
| GET | `/api/client/overview` | Active projects, unpaid invoices, recent messages. |
| GET | `/api/client/projects` | |
| GET | `/api/client/projects/:id` | Stages, tasks, messages and invoices. |
| POST | `/api/client/projects/:id/updates` | `{ body }`. Client message; the studio is emailed. |
| GET | `/api/client/invoices` | Draft invoices are never shown to clients. |
| GET | `/api/client/invoices/:id` | |
| POST | `/api/client/invoices/:id/pay` | Starts a Paystack payment; returns `authorizationUrl`. |
| POST | `/api/client/invoices/:id/verify` | `{ reference }` after Paystack redirects back. |
| POST | `/api/webhooks/paystack` | Paystack webhook (signature checked). |

## How it fits together

- **Services** are the studio's disciplines. Each has **stage templates** (Discovery,
  Design, Develop, Deploy) holding **task templates**. A new project copies its
  service's stages and tasks, which can then be edited per project.
- **Client types** pick which services a client works with. The dashboard shows
  sections for those services, plus any service the client has a project in.
- **Invoices** are in NGN or USD, stored in minor units (kobo/cents). Only `sent`
  invoices can be paid. A payment is recorded by whichever arrives first, the
  dashboard's verify call or the webhook; both are safe to repeat, and the amount
  and currency must match exactly. USD needs a Paystack account approved for USD.
- **Sessions** are a signed, httpOnly cookie. The dashboard must call the API with
  `credentials: 'include'`, and its origin must be in `CORS_ORIGINS`.
- **Admin** routes (creating clients, projects, invoices, editing templates and
  client types) come with the admin app. Until then, use the scripts above.

## Deploying on Openship

1. Set the environment variables from `.env.example` (`NODE_ENV=production`).
2. Build/start command: `npm ci && npm run migrate && npm start`.
3. In Paystack (Settings > API Keys & Webhooks), set the webhook URL to
   `https://<api-domain>/api/webhooks/paystack`.
4. Put the API and dashboard on subdomains of the same site (for example
   `api.imagicstudio.co` and `clients.imagicstudio.co`) so the session cookie works
   with `COOKIE_SAMESITE=lax`.
