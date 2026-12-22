import { sendMail } from './mailer';
import type { MailAttachment, SendMailResult } from './types';

/**
 * Options in the shape used by the original `react-native-smtp-mailer`
 * package, so existing apps can migrate by changing only the import.
 */
export interface LegacySendMailOptions {
  mailhost: string;
  port: string | number;
  /** `true` = implicit SSL, `false` = STARTTLS. Default: `true` when port is 465. */
  ssl?: boolean;
  username: string;
  password: string;
  /** Sender address. Defaults to `username` (as in the original package). */
  from?: string;
  fromName?: string;
  replyTo?: string;
  /** Comma-separated list of recipients. */
  recipients: string;
  bcc?: string[];
  subject: string;
  htmlBody: string;
  attachmentPaths?: string[];
  attachmentNames?: string[];
  /** Ignored: MIME types are detected from the file extension. Kept for compatibility. */
  attachmentTypes?: string[];
}

/**
 * Drop-in replacement for `RNSmtpMailer.sendMail(...)` from `react-native-smtp-mailer`.
 * Resolves `{ status: 'SUCCESS', messageId, accepted }`.
 */
export async function sendMailLegacy(
  options: LegacySendMailOptions
): Promise<SendMailResult & { status: 'SUCCESS' }> {
  const port = Number(options.port);
  const ssl = options.ssl ?? port === 465;
  const paths = options.attachmentPaths ?? [];
  const attachments: MailAttachment[] = paths.map((path, i) => {
    const name = options.attachmentNames?.[i];
    return name ? { path, name } : { path };
  });

  const result = await sendMail({
    host: options.mailhost,
    port,
    security: ssl ? 'ssl' : 'starttls',
    username: options.username,
    password: options.password,
    from: { address: options.from ?? options.username, name: options.fromName },
    replyTo: options.replyTo || undefined,
    to: options.recipients
      .split(',')
      .map((r) => r.trim())
      .filter(Boolean),
    bcc: options.bcc?.filter(Boolean),
    subject: options.subject,
    html: options.htmlBody,
    attachments,
  });
  return { status: 'SUCCESS', ...result };
}
