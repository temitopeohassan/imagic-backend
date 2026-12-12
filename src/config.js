// Reads and checks environment variables once, at startup.

const env = process.env;
const isProduction = env.NODE_ENV === 'production';

function list(value) {
  return (value || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

const config = {
  isProduction,
  // Openship expects 3000. Locally, .env sets 5000 because the website dev server uses 3000.
  port: Number(env.PORT) || 3000,
  // Number of proxies in front of the app (Openship's router counts as one),
  // so rate limiting sees the visitor's real IP.
  trustProxy: env.TRUST_PROXY === undefined ? 1 : Number(env.TRUST_PROXY),
  databaseUrl: env.DATABASE_URL,
  databaseSsl: env.DATABASE_SSL === 'true',

  // Browser origins allowed to call the API: the website and the client dashboard.
  corsOrigins: list(env.CORS_ORIGINS || 'http://localhost:3000,http://localhost:5173,http://localhost:5174'),
  // Public URL of the client dashboard, used in emailed links and Paystack redirects.
  clientAppUrl: (env.CLIENT_APP_URL || 'http://localhost:5173').replace(/\/+$/, ''),
  // Public URL of the admin app, used in the admin's own invite and reset links.
  adminAppUrl: (env.ADMIN_APP_URL || 'http://localhost:5174').replace(/\/+$/, ''),

  jwtSecret: env.JWT_SECRET,
  sessionDays: Number(env.SESSION_DAYS) || 7,
  cookie: {
    // Separate cookies so an admin and a client session can coexist in one browser.
    names: { client: 'imagic_session', admin: 'imagic_admin_session' },
    domain: env.COOKIE_DOMAIN || undefined,
    // 'lax' works when the API and dashboard share a site (e.g. api. and clients.
    // imagicstudio.co). Use 'none' only if they live on unrelated domains.
    sameSite: env.COOKIE_SAMESITE || 'lax',
    secure: env.COOKIE_SECURE ? env.COOKIE_SECURE === 'true' : isProduction,
  },

  mail: {
    gmailUser: env.GMAIL_USER,
    gmailAppPassword: env.GMAIL_APP_PASSWORD,
    fromName: env.MAIL_FROM_NAME || 'iMagic Studio',
    // Where studio notifications (new quotes, client messages, payments) go.
    studioInbox: env.STUDIO_INBOX || env.GMAIL_USER,
  },

  paystack: {
    secretKey: env.PAYSTACK_SECRET_KEY,
  },
};

const problems = [];
if (!config.databaseUrl) problems.push('DATABASE_URL is not set');
if (!config.jwtSecret || config.jwtSecret.length < 32) {
  problems.push('JWT_SECRET must be set to a random string of at least 32 characters');
}
if (isProduction) {
  if (!config.mail.gmailUser || !config.mail.gmailAppPassword) {
    problems.push('GMAIL_USER and GMAIL_APP_PASSWORD are required in production');
  }
  if (!config.paystack.secretKey) problems.push('PAYSTACK_SECRET_KEY is required in production');
}

export function assertConfig() {
  if (problems.length) {
    throw new Error('Invalid configuration:\n- ' + problems.join('\n- '));
  }
}

export default config;
