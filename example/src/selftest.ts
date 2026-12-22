import { Platform } from 'react-native';
import { sendMail, verifyConnection } from 'react-native-smtp-mailer-next';

const LOCAL = Platform.OS === 'android' ? '10.0.2.2' : 'localhost';
const msg = {
  from: { address: 'sender@example.com', name: 'Zoë Tester' },
  to: ['a@example.com', 'Bob <b@example.com>'],
  cc: 'c@example.com',
  bcc: ['d@example.com'],
  replyTo: 'reply@example.com',
  subject:
    'Selftest ünïcödé 👋 subject that is long enough to need folding across several encoded words',
  text: 'Plain body\n.\nline starting with a dot',
  html: '<h1>HTML body ✓</h1>',
  attachments: [
    {
      name: 'red-dot.png',
      data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==',
    },
    { name: 'résumé.txt', data: 'SGVsbG8K' },
  ],
  headers: { 'X-Selftest': '1' },
};

const results: string[] = [];
async function run(name: string, fn: () => Promise<unknown>) {
  try {
    const r = await fn();
    results.push(`${name}: OK ${JSON.stringify(r)}`);
  } catch (e: any) {
    results.push(`${name}: ERR ${e.code} ${e.message}`);
  }
}

export async function selftest() {
  await run('send-local-plain-auth', () =>
    sendMail({
      host: LOCAL,
      port: 2525,
      security: 'none',
      username: 'u',
      password: 'p',
      authMethod: 'plain',
      ...msg,
    })
  );
  await run('send-local-login-auth', () =>
    sendMail({
      host: LOCAL,
      port: 2525,
      security: 'none',
      username: 'u',
      password: 'p',
      authMethod: 'login',
      ...msg,
      attachments: undefined,
      html: undefined,
    })
  );
  await run('send-local-noauth-html-only', () =>
    sendMail({
      host: LOCAL,
      port: 2525,
      security: 'none',
      ...msg,
      text: undefined,
      attachments: undefined,
    })
  );
  await run('expect-E_TLS-starttls-unsupported', () =>
    verifyConnection({ host: LOCAL, port: 2525, security: 'starttls' })
  );
  await run('expect-E_CONNECTION-refused', () =>
    verifyConnection({
      host: LOCAL,
      port: 2999,
      security: 'none',
      timeout: 5000,
    })
  );
  await run('expect-E_ATTACHMENT', () =>
    sendMail({
      host: LOCAL,
      port: 2525,
      security: 'none',
      ...msg,
      attachments: [{ path: '/nonexistent/file.pdf' }],
    })
  );
  await run('gmail-ssl-465-noauth', () =>
    verifyConnection({ host: 'smtp.gmail.com', port: 465, security: 'ssl' })
  );
  await run('gmail-starttls-587-noauth', () =>
    verifyConnection({
      host: 'smtp.gmail.com',
      port: 587,
      security: 'starttls',
    })
  );
  await run('expect-E_AUTH-gmail-bad-creds', () =>
    verifyConnection({
      host: 'smtp.gmail.com',
      port: 465,
      security: 'ssl',
      username: 'nobody.selftest@gmail.com',
      password: 'wrong-password',
    })
  );
  await run('expect-E_TLS-or-timeout-ssl-on-587', () =>
    verifyConnection({
      host: 'smtp.gmail.com',
      port: 587,
      security: 'ssl',
      timeout: 8000,
    })
  );
  await run('expect-E_CONNECTION-bad-host', () =>
    verifyConnection({ host: 'no-such-host.invalid', port: 465, timeout: 8000 })
  );
  await sendMail({
    host: LOCAL,
    port: 2525,
    security: 'none',
    from: 'selftest@example.com',
    to: 'results@example.com',
    subject: `SELFTEST RESULTS ${Platform.OS}`,
    text: results.join('\n'),
  });
}
