import nodemailer from "nodemailer";

/**
 * Outgoing email. Enabled by setting SMTP_URL (for example smtps://user:password@smtp.example.com);
 * with it set, new accounts must verify their email address before they can sign in.
 */
export const mailEnabled = () => Boolean(process.env.SMTP_URL);

export async function sendMail(message: { to: string; subject: string; text: string }) {
  if (!process.env.SMTP_URL) {
    // Development without a mail server: print the message so links (password reset, email change) can still be followed.
    if (process.env.NODE_ENV === "production") throw new Error("SMTP_URL is not set");
    console.log(`[mail] to=${message.to} subject=${message.subject}\n${message.text}`);
    return;
  }
  const transport = nodemailer.createTransport(process.env.SMTP_URL);
  await transport.sendMail({ from: process.env.EMAIL_FROM ?? "AgentHub <no-reply@localhost>", ...message });
}
