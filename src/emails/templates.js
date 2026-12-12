// Email content. Each function returns { subject, text, html }.
import config from '../config.js';
import { formatMoney } from '../lib/money.js';

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Wraps body HTML in a simple branded layout.
function layout(bodyHtml) {
  return `<!DOCTYPE html><html><body style="margin:0;background:#F2F2F3;font-family:Arial,Helvetica,sans-serif;color:#111113">
<table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff">
<tr><td style="background:#000000;padding:20px 28px;color:#ffffff;font-size:18px;font-weight:bold">iMagic <span style="color:#FF00FF">Studio</span></td></tr>
<tr><td style="padding:28px;font-size:15px;line-height:1.6">${bodyHtml}</td></tr>
<tr><td style="padding:16px 28px;font-size:12px;color:#5E5E66;border-top:1px solid #e5e5e7">iMagic Studio &middot; imagicstudio.co</td></tr>
</table></td></tr></table></body></html>`;
}

function button(href, label) {
  return `<p style="margin:24px 0"><a href="${esc(href)}" style="background:#FF00FF;color:#000000;padding:12px 22px;text-decoration:none;font-weight:bold;display:inline-block">${esc(label)}</a></p>`;
}

function fieldsTable(rows) {
  return `<table cellpadding="6" cellspacing="0" style="border-collapse:collapse;font-size:14px">${rows
    .filter(([, v]) => v)
    .map(
      ([k, v]) =>
        `<tr><td style="color:#5E5E66;vertical-align:top;white-space:nowrap">${esc(k)}</td><td>${esc(v).replace(/\n/g, '<br>')}</td></tr>`
    )
    .join('')}</table>`;
}

function fieldsText(rows) {
  return rows
    .filter(([, v]) => v)
    .map(([k, v]) => `${k}: ${v}`)
    .join('\n');
}

// ---- Website quote form ----

function quoteRows(q) {
  return [
    ['Name', q.name],
    ['Email', q.email],
    ['Phone', q.phone],
    ['Company', q.company],
    ['Country', q.country],
    ['Industry', q.industry],
    ['Service', q.serviceRequired],
    ['Turnaround', q.estimatedTurnaround],
    ['Budget', q.budget],
    ['Description', q.description],
  ];
}

export function quoteToStudio(q) {
  const rows = quoteRows(q);
  return {
    subject: `New quote request: ${q.company}${q.serviceRequired ? ` (${q.serviceRequired})` : ''}`,
    text: `A new quote request came in from the website.\n\n${fieldsText(rows)}`,
    html: layout(`<p>A new quote request came in from the website. Reply to this email to answer ${esc(q.name)} directly.</p>${fieldsTable(rows)}`),
  };
}

export function quoteConfirmation(q) {
  const first = q.name.split(' ')[0];
  return {
    subject: 'We received your quote request',
    text: `Hi ${first},\n\nThanks for telling us about your project. We've received your request and will get back to you within two working days.\n\nHere's what you sent us:\n\n${fieldsText(quoteRows(q))}\n\niMagic Studio`,
    html: layout(`<p>Hi ${esc(first)},</p><p>Thanks for telling us about your project. We've received your request and will get back to you within two working days.</p><p>Here's what you sent us:</p>${fieldsTable(quoteRows(q))}<p>iMagic Studio</p>`),
  };
}

// ---- Accounts ----

export function invite({ name, companyName, link }) {
  return {
    subject: 'Your iMagic Studio client dashboard',
    text: `Hi ${name},\n\nWe've set up a client dashboard for ${companyName}. There you can follow your projects, message the team and pay invoices.\n\nSet your password to get started (this link expires in 7 days):\n${link}\n\niMagic Studio`,
    html: layout(`<p>Hi ${esc(name)},</p><p>We've set up a client dashboard for <strong>${esc(companyName)}</strong>. There you can follow your projects, message the team and pay invoices.</p><p>Set your password to get started. This link expires in 7 days.</p>${button(link, 'Set your password')}<p>iMagic Studio</p>`),
  };
}

export function passwordReset({ name, link }) {
  return {
    subject: 'Reset your iMagic Studio password',
    text: `Hi ${name},\n\nUse this link to choose a new password (it expires in 1 hour):\n${link}\n\nIf you didn't ask for this, you can ignore this email.\n\niMagic Studio`,
    html: layout(`<p>Hi ${esc(name)},</p><p>Use the button below to choose a new password. The link expires in 1 hour.</p>${button(link, 'Reset password')}<p>If you didn't ask for this, you can ignore this email.</p>`),
  };
}

// ---- Projects ----

export function clientMessageToStudio({ companyName, authorName, projectName, projectId, body }) {
  return {
    subject: `Message from ${companyName}: ${projectName}`,
    text: `${authorName} (${companyName}) wrote on "${projectName}" (project ${projectId}):\n\n${body}`,
    html: layout(`<p><strong>${esc(authorName)}</strong> (${esc(companyName)}) wrote on <strong>${esc(projectName)}</strong>:</p><blockquote style="margin:0;padding:12px 16px;border-left:3px solid #FF00FF;background:#F2F2F3">${esc(body).replace(/\n/g, '<br>')}</blockquote><p style="font-size:12px;color:#5E5E66">Project ID: ${esc(projectId)}</p>`),
  };
}

// ---- Payments ----

export function paymentReceipt({ name, invoice }) {
  const amount = formatMoney(invoice.total, invoice.currency);
  const link = `${config.clientAppUrl}/invoices/${invoice.id}`;
  return {
    subject: `Payment received: invoice ${invoice.number}`,
    text: `Hi ${name},\n\nWe've received your payment of ${amount} for invoice ${invoice.number}. Thank you.\n\nView the invoice: ${link}\n\niMagic Studio`,
    html: layout(`<p>Hi ${esc(name)},</p><p>We've received your payment of <strong>${esc(amount)}</strong> for invoice <strong>${esc(invoice.number)}</strong>. Thank you.</p>${button(link, 'View invoice')}<p>iMagic Studio</p>`),
  };
}

export function paymentToStudio({ companyName, invoice, reference }) {
  const amount = formatMoney(invoice.total, invoice.currency);
  return {
    subject: `Invoice ${invoice.number} paid by ${companyName}`,
    text: `${companyName} paid invoice ${invoice.number}: ${amount}.\nPaystack reference: ${reference}`,
    html: layout(`<p><strong>${esc(companyName)}</strong> paid invoice <strong>${esc(invoice.number)}</strong>: ${esc(amount)}.</p><p>Paystack reference: ${esc(reference)}</p>`),
  };
}

// ---- Sent from the admin ----

export function studioMessageToClient({ name, projectName, projectId, body }) {
  const link = `${config.clientAppUrl}/projects/${projectId}`;
  return {
    subject: `New message on ${projectName}`,
    text: `Hi ${name},\n\niMagic Studio posted a message on "${projectName}":\n\n${body}\n\nReply in your dashboard: ${link}\n\niMagic Studio`,
    html: layout(`<p>Hi ${esc(name)},</p><p>We posted a message on <strong>${esc(projectName)}</strong>:</p><blockquote style="margin:0;padding:12px 16px;border-left:3px solid #FF00FF;background:#F2F2F3">${esc(body).replace(/\n/g, '<br>')}</blockquote>${button(link, 'Open project')}<p>iMagic Studio</p>`),
  };
}

export function invoiceSent({ name, invoice, reminder = false }) {
  const amount = formatMoney(invoice.total, invoice.currency);
  const link = `${config.clientAppUrl}/invoices/${invoice.id}`;
  const due = invoice.due_date ? ` It is due on ${invoice.due_date}.` : '';
  const intro = reminder
    ? `A reminder that invoice ${invoice.number} for ${amount} is still open.${due}`
    : `Invoice ${invoice.number} for ${amount} is ready.${due}`;
  return {
    subject: reminder ? `Reminder: invoice ${invoice.number}` : `Invoice ${invoice.number} from iMagic Studio`,
    text: `Hi ${name},\n\n${intro}\n\nView and pay it online: ${link}\n\niMagic Studio`,
    html: layout(`<p>Hi ${esc(name)},</p><p>${esc(intro)}</p>${button(link, 'View and pay')}<p>iMagic Studio</p>`),
  };
}

export function adminInvite({ name, link }) {
  return {
    subject: 'Set your iMagic Studio admin password',
    text: `Hi ${name},\n\nYour iMagic Studio admin account is ready. Set your password (this link expires in 7 days):\n${link}`,
    html: layout(`<p>Hi ${esc(name)},</p><p>Your iMagic Studio admin account is ready. This link expires in 7 days.</p>${button(link, 'Set your password')}`),
  };
}
