import { sendMail, verifyConnection } from './mailer';
import { sendMailLegacy } from './legacy';

export * from './types';
export { SmtpError } from './normalize';
export { sendMail, verifyConnection } from './mailer';
export { sendMailLegacy, type LegacySendMailOptions } from './legacy';

const SmtpMailer = { sendMail, verifyConnection, sendMailLegacy };
export default SmtpMailer;
