// Sends email through Gmail SMTP. Without Gmail credentials (local development)
// messages are printed to the console instead of being sent.
import nodemailer from 'nodemailer';
import config from '../config.js';

const { gmailUser, gmailAppPassword, fromName } = config.mail;
const useGmail = Boolean(gmailUser && gmailAppPassword);

const transport = useGmail
  ? nodemailer.createTransport({
      service: 'gmail',
      // A Gmail "app password" (needs 2-Step Verification), not the account password.
      auth: { user: gmailUser, pass: gmailAppPassword },
    })
  : null;

// message: { to, subject, text, html, replyTo }
export async function sendMail(message) {
  if (!useGmail) {
    console.log(
      `\n[mail:console] To: ${message.to}\nSubject: ${message.subject}\n\n${message.text}\n`
    );
    return;
  }
  await transport.sendMail({
    from: { name: fromName, address: gmailUser },
    ...message,
  });
}

// Sends without failing the request; logs the problem instead. Returns true if sent.
export async function trySendMail(message) {
  try {
    await sendMail(message);
    return true;
  } catch (err) {
    console.error(`Email "${message.subject}" to ${message.to} failed:`, err.message);
    return false;
  }
}
