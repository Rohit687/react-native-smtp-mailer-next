import type {
  MailAddress,
  MailAttachment,
  SendMailOptions,
  SmtpConfig,
  SmtpErrorCode,
  SmtpSecurity,
} from './types';

export class SmtpError extends Error {
  code: SmtpErrorCode;
  constructor(code: SmtpErrorCode, message: string) {
    super(message);
    this.name = 'SmtpError';
    this.code = code;
  }
}

export interface NormalizedAddress {
  address: string;
  name?: string;
}

const invalid = (message: string) =>
  new SmtpError('E_INVALID_OPTIONS', message);

// Deliberately loose: one "@", no whitespace, no angle brackets / CRLF (header injection).
const ADDRESS_RE = /^[^\s@<>,;"]+@[^\s@<>,;"]+$/;

export function normalizeAddress(
  value: MailAddress,
  field: string
): NormalizedAddress {
  let address: string;
  let name: string | undefined;

  if (typeof value === 'string') {
    // Accept "Name <addr@host>" as well as a bare address.
    const match = value.trim().match(/^(.*?)\s*<([^>]+)>$/);
    if (match) {
      name = match[1]!.replace(/^"|"$/g, '').trim() || undefined;
      address = match[2]!.trim();
    } else {
      address = value.trim();
    }
  } else if (
    value &&
    typeof value === 'object' &&
    typeof value.address === 'string'
  ) {
    address = value.address.trim();
    name = value.name?.trim() || undefined;
  } else {
    throw invalid(
      `"${field}" must be an email address string or { address, name }`
    );
  }

  if (!ADDRESS_RE.test(address)) {
    throw invalid(`"${field}" contains an invalid email address: "${address}"`);
  }
  if (name !== undefined && /[\r\n]/.test(name)) {
    throw invalid(`"${field}" display name must not contain line breaks`);
  }
  return name ? { address, name } : { address };
}

function normalizeList(
  value: MailAddress | MailAddress[] | undefined,
  field: string
): NormalizedAddress[] {
  if (value === undefined || value === null) return [];
  const list = Array.isArray(value) ? value : [value];
  return list.map((v, i) => normalizeAddress(v, `${field}[${i}]`));
}

function defaultPort(security: SmtpSecurity): number {
  switch (security) {
    case 'ssl':
      return 465;
    case 'none':
      return 25;
    default:
      return 587;
  }
}

export function normalizeConfig(config: SmtpConfig) {
  if (!config || typeof config !== 'object')
    throw invalid('options must be an object');
  if (typeof config.host !== 'string' || !config.host.trim()) {
    throw invalid('"host" is required');
  }
  if (config.port !== undefined) {
    if (
      !Number.isInteger(config.port) ||
      config.port < 1 ||
      config.port > 65535
    ) {
      throw invalid('"port" must be an integer between 1 and 65535');
    }
  }
  const security: SmtpSecurity =
    config.security ?? (config.port === 465 ? 'ssl' : 'starttls');
  if (!['ssl', 'starttls', 'none'].includes(security)) {
    throw invalid('"security" must be one of "ssl", "starttls", "none"');
  }
  const authMethod = config.authMethod ?? 'auto';
  if (!['auto', 'plain', 'login', 'xoauth2'].includes(authMethod)) {
    throw invalid(
      '"authMethod" must be one of "auto", "plain", "login", "xoauth2"'
    );
  }
  if (config.password && !config.username) {
    throw invalid('"username" is required when "password" is set');
  }
  if (config.username && !config.password) {
    throw invalid('"password" is required when "username" is set');
  }
  const timeout = config.timeout ?? 30000;
  if (typeof timeout !== 'number' || !(timeout > 0)) {
    throw invalid('"timeout" must be a positive number of milliseconds');
  }

  return {
    host: config.host.trim(),
    port: config.port ?? defaultPort(security),
    security,
    username: config.username ?? '',
    password: config.password ?? '',
    authMethod,
    timeout,
    allowInvalidCertificates: !!config.allowInvalidCertificates,
    clientHostname: config.clientHostname?.trim() || 'localhost',
  };
}

function normalizeAttachment(a: MailAttachment, i: number) {
  const field = `attachments[${i}]`;
  if (!a || typeof a !== 'object')
    throw invalid(`"${field}" must be an object`);
  const hasPath = typeof a.path === 'string' && a.path.length > 0;
  const hasData = typeof a.data === 'string' && a.data.length > 0;
  if (hasPath === hasData) {
    throw invalid(`"${field}" needs exactly one of "path" or "data"`);
  }
  let name = a.name;
  if (!name && hasPath) {
    const last = a.path!.split(/[\\/]/).pop() ?? '';
    try {
      name = decodeURIComponent(last.split('?')[0]!);
    } catch {
      name = last;
    }
  }
  if (!name) throw invalid(`"${field}.name" is required when using "data"`);
  if (/[\r\n"]/.test(name))
    throw invalid(`"${field}.name" contains invalid characters`);

  return {
    ...(hasPath ? { path: a.path } : { data: a.data!.replace(/\s+/g, '') }),
    name,
    ...(a.mimeType ? { mimeType: a.mimeType } : {}),
  };
}

export function normalizeSendMailOptions(options: SendMailOptions) {
  const config = normalizeConfig(options);

  const from = normalizeAddress(options.from, 'from');
  const to = normalizeList(options.to, 'to');
  const cc = normalizeList(options.cc, 'cc');
  const bcc = normalizeList(options.bcc, 'bcc');
  if (to.length + cc.length + bcc.length === 0) {
    throw invalid('at least one recipient ("to", "cc" or "bcc") is required');
  }
  const replyTo = options.replyTo
    ? normalizeAddress(options.replyTo, 'replyTo')
    : undefined;

  if (typeof options.subject !== 'string')
    throw invalid('"subject" must be a string');
  if (/[\r\n]/.test(options.subject))
    throw invalid('"subject" must not contain line breaks');
  if (options.text === undefined && options.html === undefined) {
    throw invalid('either "text" or "html" is required');
  }

  const headers: Record<string, string> = {};
  for (const [key, value] of Object.entries(options.headers ?? {})) {
    if (!/^[!-9;-~]+$/.test(key)) throw invalid(`invalid header name "${key}"`);
    if (typeof value !== 'string' || /[\r\n]/.test(value)) {
      throw invalid(`header "${key}" must be a single-line string`);
    }
    headers[key] = value;
  }

  return {
    ...config,
    from,
    to,
    cc,
    bcc,
    ...(replyTo ? { replyTo } : {}),
    subject: options.subject,
    ...(options.text !== undefined ? { text: String(options.text) } : {}),
    ...(options.html !== undefined ? { html: String(options.html) } : {}),
    attachments: (options.attachments ?? []).map(normalizeAttachment),
    headers,
  };
}
