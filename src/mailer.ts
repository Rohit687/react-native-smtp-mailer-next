import { Platform } from 'react-native';
import NativeSmtpMailerNext, { type Spec } from './NativeSmtpMailerNext';
import {
  normalizeConfig,
  normalizeSendMailOptions,
  SmtpError,
} from './normalize';
import type {
  SendMailOptions,
  SendMailResult,
  SmtpConfig,
  SmtpErrorCode,
} from './types';

const LINKING_ERROR =
  `The package 'react-native-smtp-mailer-next' doesn't seem to be linked. Make sure:\n\n` +
  Platform.select({ ios: "- You have run 'pod install'\n", default: '' }) +
  '- You rebuilt the app after installing the package\n' +
  '- You are not using Expo Go (use a development build instead)\n' +
  '- The New Architecture is enabled\n';

function getNative(): Spec {
  if (!NativeSmtpMailerNext) {
    throw new SmtpError(
      'E_UNKNOWN',
      Platform.OS === 'ios' || Platform.OS === 'android'
        ? LINKING_ERROR
        : `'react-native-smtp-mailer-next' is not supported on ${Platform.OS}`
    );
  }
  return NativeSmtpMailerNext;
}

const KNOWN_CODES: SmtpErrorCode[] = [
  'E_INVALID_OPTIONS',
  'E_CONNECTION',
  'E_TIMEOUT',
  'E_TLS',
  'E_AUTH',
  'E_ATTACHMENT',
  'E_SEND',
  'E_UNKNOWN',
];

function toSmtpError(e: unknown): SmtpError {
  if (e instanceof SmtpError) return e;
  const err = e as { code?: string; message?: string };
  const code = KNOWN_CODES.includes(err?.code as SmtpErrorCode)
    ? (err.code as SmtpErrorCode)
    : 'E_UNKNOWN';
  return new SmtpError(code, err?.message ?? String(e));
}

/**
 * Sends an email through an SMTP server.
 *
 * @example
 * await sendMail({
 *   host: 'smtp.gmail.com',
 *   port: 465,
 *   security: 'ssl',
 *   username: 'me@gmail.com',
 *   password: 'app-password',
 *   from: { address: 'me@gmail.com', name: 'Me' },
 *   to: 'you@example.com',
 *   subject: 'Hello',
 *   text: 'Hi there!',
 * });
 *
 * @throws {SmtpError} with a `code` describing the failure
 */
export async function sendMail(
  options: SendMailOptions
): Promise<SendMailResult> {
  try {
    const normalized = normalizeSendMailOptions(options);
    const result = (await getNative().sendMail(normalized)) as SendMailResult;
    return { messageId: result.messageId, accepted: result.accepted ?? [] };
  } catch (e) {
    throw toSmtpError(e);
  }
}

/**
 * Checks that the server is reachable, TLS works and the credentials are
 * accepted, without sending an email. Resolves `true` or rejects with an `SmtpError`.
 */
export async function verifyConnection(config: SmtpConfig): Promise<true> {
  try {
    await getNative().verify(normalizeConfig(config));
    return true;
  } catch (e) {
    throw toSmtpError(e);
  }
}
