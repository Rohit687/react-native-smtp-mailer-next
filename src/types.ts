/**
 * How the connection to the SMTP server is secured.
 *
 * - `ssl`      – implicit TLS from the first byte (usually port 465)
 * - `starttls` – plain connection upgraded with STARTTLS (usually port 587). Fails if the server does not offer STARTTLS.
 * - `none`     – no encryption (usually port 25 or a local test server). Never use with real credentials.
 */
export type SmtpSecurity = 'ssl' | 'starttls' | 'none';

/**
 * SMTP authentication mechanism.
 *
 * - `auto`    – picks PLAIN or LOGIN based on what the server advertises (default)
 * - `plain`   – AUTH PLAIN
 * - `login`   – AUTH LOGIN
 * - `xoauth2` – AUTH XOAUTH2 (Gmail / Outlook OAuth). Pass the access token as `password`.
 */
export type SmtpAuthMethod = 'auto' | 'plain' | 'login' | 'xoauth2';

export interface SmtpConfig {
  /** SMTP server hostname, e.g. `smtp.gmail.com`. */
  host: string;
  /** SMTP port. Defaults to 465 for `ssl`, 587 for `starttls`, 25 for `none`. */
  port?: number;
  /** Connection security. Defaults to `ssl` when port is 465, otherwise `starttls`. */
  security?: SmtpSecurity;
  /** Username for SMTP AUTH. Omit to send without authentication. */
  username?: string;
  /** Password, app password, or OAuth2 access token (with `authMethod: 'xoauth2'`). */
  password?: string;
  /** Authentication mechanism. Default `auto`. */
  authMethod?: SmtpAuthMethod;
  /** Connect / read / write timeout in milliseconds. Default 30000. */
  timeout?: number;
  /**
   * Accept self-signed or otherwise invalid TLS certificates.
   * **Only for local development.** Default `false`.
   */
  allowInvalidCertificates?: boolean;
  /** Name sent with EHLO/HELO. Default `localhost`. */
  clientHostname?: string;
}

/** An address as a plain string (`a@b.com`) or with a display name. */
export type MailAddress = string | { address: string; name?: string };

export interface MailAttachment {
  /**
   * Absolute file path or `file://` URI. On Android a `content://` URI also works.
   * Either `path` or `data` is required.
   */
  path?: string;
  /** Base64-encoded file content, as an alternative to `path`. */
  data?: string;
  /** File name shown to the recipient. Defaults to the last path component. Required with `data`. */
  name?: string;
  /** MIME type. Guessed from the file extension when omitted. */
  mimeType?: string;
}

export interface MailMessage {
  /** Sender address. */
  from: MailAddress;
  /** One or more recipients. */
  to: MailAddress | MailAddress[];
  cc?: MailAddress | MailAddress[];
  bcc?: MailAddress | MailAddress[];
  replyTo?: MailAddress;
  subject: string;
  /** Plain text body. */
  text?: string;
  /** HTML body. When both `text` and `html` are set, a multipart/alternative message is sent. */
  html?: string;
  attachments?: MailAttachment[];
  /** Extra headers, e.g. `{ 'X-Priority': '1' }`. */
  headers?: Record<string, string>;
}

export type SendMailOptions = SmtpConfig & MailMessage;

export interface SendMailResult {
  /** The Message-ID header of the sent email, e.g. `<uuid@example.com>`. */
  messageId: string;
  /** All recipient addresses (to + cc + bcc) the server accepted. */
  accepted: string[];
}

/** Error codes used when a promise rejects (`error.code`). */
export type SmtpErrorCode =
  | 'E_INVALID_OPTIONS'
  | 'E_CONNECTION'
  | 'E_TIMEOUT'
  | 'E_TLS'
  | 'E_AUTH'
  | 'E_ATTACHMENT'
  | 'E_SEND'
  | 'E_UNKNOWN';
