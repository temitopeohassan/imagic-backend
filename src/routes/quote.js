// POST /api/quote — the website's "Request a quote" form.
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import config from '../config.js';
import { query } from '../db.js';
import { trySendMail } from '../lib/mailer.js';
import * as emails from '../emails/templates.js';

const router = Router();

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { message: 'Too many requests. Please try again in a few minutes.' },
});

const optional = (max) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => v || null);

const QuoteSchema = z.object({
  name: z.string().trim().min(1, 'Please enter your name').max(120),
  email: z.email('Please enter a valid email address').max(254),
  phone: z.string().trim().min(5, 'Please enter your phone number').max(40),
  company: z.string().trim().min(1, 'Please enter your company name').max(160),
  country: optional(80),
  industry: optional(120),
  serviceRequired: optional(120),
  estimatedTurnaround: optional(80),
  budget: optional(80),
  description: optional(5000),
  // Honeypot: hidden on the form, so only bots fill it in.
  prefix: z.string().optional(),
});

const SUCCESS = { message: "Thanks! We've received your request and will be in touch within two working days." };

router.post('/', limiter, async (req, res) => {
  const quote = QuoteSchema.parse(req.body ?? {});
  if (quote.prefix) return res.json(SUCCESS);

  const { rows } = await query(
    `INSERT INTO quote_requests
       (name, email, phone, company, country, industry, service_required,
        estimated_turnaround, budget, description, ip, user_agent)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     RETURNING id`,
    [
      quote.name, quote.email, quote.phone, quote.company, quote.country, quote.industry,
      quote.serviceRequired, quote.estimatedTurnaround, quote.budget, quote.description,
      req.ip, req.get('user-agent')?.slice(0, 300) ?? null,
    ]
  );

  // The request is saved either way; email problems are logged, not shown.
  const toStudio = emails.quoteToStudio(quote);
  const sent = await trySendMail({ to: config.mail.studioInbox, replyTo: quote.email, ...toStudio });
  await trySendMail({ to: quote.email, ...emails.quoteConfirmation(quote) });
  if (sent) await query('UPDATE quote_requests SET email_sent = true WHERE id = $1', [rows[0].id]);

  res.json(SUCCESS);
});

export default router;
