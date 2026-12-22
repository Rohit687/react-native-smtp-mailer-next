/// <reference types="jest" />
jest.mock('react-native', () => ({
  Platform: { OS: 'ios', select: (o: any) => o.ios ?? o.default },
  TurboModuleRegistry: { get: () => null },
}));
jest.mock('../NativeSmtpMailerNext', () => ({
  __esModule: true,
  default: { sendMail: jest.fn(), verify: jest.fn() },
}));

import {
  sendMail,
  sendMailLegacy,
  SmtpError,
  verifyConnection,
} from '../index';
import { normalizeAddress, normalizeSendMailOptions } from '../normalize';
import NativeModule from '../NativeSmtpMailerNext';

const mockNative = NativeModule as unknown as {
  sendMail: jest.Mock;
  verify: jest.Mock;
};

const base = {
  host: 'smtp.example.com',
  from: 'me@example.com',
  to: 'you@example.com',
  subject: 'Hi',
  text: 'Hello',
};

beforeEach(() => {
  mockNative.sendMail.mockReset().mockResolvedValue({
    messageId: '<id@example.com>',
    accepted: ['you@example.com'],
  });
  mockNative.verify.mockReset().mockResolvedValue(true);
});

describe('normalizeAddress', () => {
  it('parses bare, named and object addresses', () => {
    expect(normalizeAddress('a@b.co', 'x')).toEqual({ address: 'a@b.co' });
    expect(normalizeAddress('"Jane Doe" <jane@b.co>', 'x')).toEqual({
      address: 'jane@b.co',
      name: 'Jane Doe',
    });
    expect(normalizeAddress({ address: 'j@b.co', name: 'J' }, 'x')).toEqual({
      address: 'j@b.co',
      name: 'J',
    });
  });

  it('rejects invalid addresses and header injection', () => {
    expect(() => normalizeAddress('nope', 'to')).toThrow(SmtpError);
    expect(() => normalizeAddress('a@b.co\r\nBcc: x@y.z', 'to')).toThrow(
      /invalid email/
    );
    expect(() =>
      normalizeAddress({ address: 'a@b.co', name: 'x\ny' }, 'to')
    ).toThrow(/line breaks/);
  });
});

describe('normalizeSendMailOptions', () => {
  it('applies defaults', () => {
    const n = normalizeSendMailOptions(base);
    expect(n).toMatchObject({
      port: 587,
      security: 'starttls',
      authMethod: 'auto',
      timeout: 30000,
      allowInvalidCertificates: false,
      clientHostname: 'localhost',
      to: [{ address: 'you@example.com' }],
      cc: [],
      bcc: [],
      attachments: [],
    });
  });

  it('infers ssl from port 465 and port from security', () => {
    expect(normalizeSendMailOptions({ ...base, port: 465 }).security).toBe(
      'ssl'
    );
    expect(normalizeSendMailOptions({ ...base, security: 'ssl' }).port).toBe(
      465
    );
    expect(normalizeSendMailOptions({ ...base, security: 'none' }).port).toBe(
      25
    );
  });

  it('validates required fields', () => {
    expect(() => normalizeSendMailOptions({ ...base, host: '' })).toThrow(
      /host/
    );
    expect(() => normalizeSendMailOptions({ ...base, to: [] })).toThrow(
      /recipient/
    );
    expect(() =>
      normalizeSendMailOptions({ ...base, text: undefined })
    ).toThrow(/text/);
    expect(() => normalizeSendMailOptions({ ...base, port: 70000 })).toThrow(
      /port/
    );
    expect(() =>
      normalizeSendMailOptions({ ...base, subject: 'a\r\nb' })
    ).toThrow(/subject/);
    expect(() => normalizeSendMailOptions({ ...base, username: 'u' })).toThrow(
      /password/
    );
    expect(() =>
      normalizeSendMailOptions({ ...base, headers: { 'X-A': 'a\nb' } })
    ).toThrow(/single-line/);
  });

  it('normalizes attachments', () => {
    const n = normalizeSendMailOptions({
      ...base,
      attachments: [
        { path: 'file:///tmp/My%20Report.pdf' },
        { data: 'aGVs\nbG8=', name: 'a.txt' },
      ],
    });
    expect(n.attachments).toEqual([
      { path: 'file:///tmp/My%20Report.pdf', name: 'My Report.pdf' },
      { data: 'aGVsbG8=', name: 'a.txt' },
    ]);
    expect(() =>
      normalizeSendMailOptions({ ...base, attachments: [{ data: 'x' }] })
    ).toThrow(/name/);
    expect(() =>
      normalizeSendMailOptions({ ...base, attachments: [{}] })
    ).toThrow(/exactly one/);
  });
});

describe('sendMail', () => {
  it('calls native with normalized options and returns the result', async () => {
    const result = await sendMail({ ...base, cc: ['c@example.com'] });
    expect(result).toEqual({
      messageId: '<id@example.com>',
      accepted: ['you@example.com'],
    });
    expect(mockNative.sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        host: 'smtp.example.com',
        cc: [{ address: 'c@example.com' }],
      })
    );
  });

  it('rejects with E_INVALID_OPTIONS without calling native', async () => {
    await expect(sendMail({ ...base, from: 'bad' })).rejects.toMatchObject({
      code: 'E_INVALID_OPTIONS',
    });
    expect(mockNative.sendMail).not.toHaveBeenCalled();
  });

  it('maps native rejections to SmtpError', async () => {
    mockNative.sendMail.mockRejectedValue(
      Object.assign(new Error('535 bad creds'), { code: 'E_AUTH' })
    );
    const err = await sendMail(base).catch((e) => e);
    expect(err).toBeInstanceOf(SmtpError);
    expect(err.code).toBe('E_AUTH');
  });
});

describe('verifyConnection', () => {
  it('passes only connection config to native', async () => {
    await expect(
      verifyConnection({ host: 'smtp.example.com', port: 465 })
    ).resolves.toBe(true);
    expect(mockNative.verify).toHaveBeenCalledWith(
      expect.objectContaining({ host: 'smtp.example.com', security: 'ssl' })
    );
  });
});

describe('sendMailLegacy', () => {
  it('maps the react-native-smtp-mailer option shape', async () => {
    const res = await sendMailLegacy({
      mailhost: 'smtp.gmail.com',
      port: '465',
      ssl: true,
      username: 'me@gmail.com',
      password: 'pw',
      fromName: 'Me',
      recipients: 'a@x.com, b@x.com',
      bcc: ['c@x.com'],
      subject: 'S',
      htmlBody: '<b>hi</b>',
      attachmentPaths: ['/tmp/a.pdf'],
      attachmentNames: ['report.pdf'],
      attachmentTypes: ['pdf'],
    });
    expect(res.status).toBe('SUCCESS');
    expect(mockNative.sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        host: 'smtp.gmail.com',
        port: 465,
        security: 'ssl',
        from: { address: 'me@gmail.com', name: 'Me' },
        to: [{ address: 'a@x.com' }, { address: 'b@x.com' }],
        bcc: [{ address: 'c@x.com' }],
        html: '<b>hi</b>',
        attachments: [{ path: '/tmp/a.pdf', name: 'report.pdf' }],
      })
    );
  });
});
