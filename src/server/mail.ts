import nodemailer from "nodemailer";

/**
 * Outgoing email. Enabled by setting SMTP_URL (for example smtps://user:password@smtp.example.com);
 * with it set, new accounts must verify their email address before they can sign in.
 */
export const mailEnabled = () => Boolean(process.env.SMTP_URL);

export async function sendMail(message: { to: string; subject: string; text: string }) {
  const transport = nodemailer.createTransport(process.env.SMTP_URL);
  await transport.sendMail({ from: process.env.EMAIL_FROM ?? "AgentHub <no-reply@localhost>", ...message });
}
