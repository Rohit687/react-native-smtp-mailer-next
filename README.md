# react-native-smtp-mailer-next

[![npm](https://img.shields.io/npm/v/react-native-smtp-mailer-next.svg)](https://www.npmjs.com/package/react-native-smtp-mailer-next)
[![license](https://img.shields.io/npm/l/react-native-smtp-mailer-next.svg)](LICENSE)
![platforms](https://img.shields.io/badge/platforms-iOS%20%7C%20Android-blue)
![new architecture](https://img.shields.io/badge/New%20Architecture-TurboModule-6e40c9)

Send email directly from a React Native app over **SMTP**, on **iOS and Android**. You don't need a backend or a third-party mail API.

This is a rewrite of [`react-native-smtp-mailer`](https://github.com/angelos3lex/react-native-smtp-mailer) for current React Native:

| | `react-native-smtp-mailer` | **`react-native-smtp-mailer-next`** |
|---|---|---|
| Architecture | Legacy bridge | **TurboModule (New Architecture)** |
| iOS engine | MailCore2 pod (large, unmaintained) | **No dependencies**, built on `NSURLSessionStreamTask` |
| Android engine | JavaMail | Jakarta/JavaMail `android-mail` 1.6.8 |
| TypeScript | – | **Full types** |
| Security | `ssl` boolean | `ssl` / `starttls` / `none`, STARTTLS enforced |
| Auth | LOGIN | **PLAIN, LOGIN, XOAUTH2** (Gmail/Outlook OAuth) |
| Body | HTML | Text, HTML, or **both** (multipart/alternative) |
| CC / Reply-To / custom headers | partial | ✅ |
| Attachments | file paths + manual types | file paths, `file://`, Android `content://`, **base64 data**; MIME type detected automatically |
| Errors | strings | **Typed error codes** (`E_AUTH`, `E_TLS`, `E_TIMEOUT`…) |
| Connection test | – | `verifyConnection()` |
| Migration | – | `sendMailLegacy()` accepts the old options as-is |

---

## Requirements

- React Native **0.76+** with the **New Architecture** enabled (the default since 0.76)
- iOS 15.1+
- Android minSdk 24+
- Expo: works in a [development build](https://docs.expo.dev/develop/development-builds/introduction/) (`npx expo prebuild`). It does **not** work in Expo Go.

## Installation

```sh
npm install react-native-smtp-mailer-next
# or
yarn add react-native-smtp-mailer-next
```

**iOS**

```sh
cd ios && pod install
```

**Android:** no extra steps. The library adds the `INTERNET` permission and its own ProGuard/R8 rules.

Rebuild the app afterwards (`npx react-native run-ios` / `run-android`).

## Quick start

```ts
import { sendMail } from 'react-native-smtp-mailer-next';

const { messageId } = await sendMail({
  host: 'smtp.gmail.com',
  port: 465,
  security: 'ssl',
  username: 'you@gmail.com',
  password: 'your-16-char-app-password',

  from: { address: 'you@gmail.com', name: 'My App' },
  to: ['friend@example.com'],
  subject: 'Hello from React Native',
  text: 'Plain-text version',
  html: '<h1>Hello!</h1><p>HTML version</p>',
});
```

## Examples

### Attachments

```ts
await sendMail({
  ...smtpConfig,
  from: 'reports@myapp.com',
  to: 'boss@example.com',
  subject: 'Monthly report',
  text: 'Report attached.',
  attachments: [
    // An absolute path or file:// URI, e.g. from react-native-fs or a document picker
    { path: '/var/mobile/Containers/Data/.../report.pdf' },
    { path: 'file:///data/user/0/com.myapp/cache/photo.jpg', name: 'photo.jpg' },

    // Android only: content:// URIs, e.g. from a document picker
    { path: 'content://com.android.providers.media.documents/document/image%3A42' },

    // In-memory base64 content (name is required)
    { data: 'SGVsbG8gd29ybGQh', name: 'hello.txt', mimeType: 'text/plain' },
  ],
});
```

If you leave out `mimeType`, it is detected from the file extension.

### CC, BCC, Reply-To and custom headers

```ts
await sendMail({
  ...smtpConfig,
  from: 'Support <support@myapp.com>',            // "Name <address>" works too
  to: [{ address: 'a@example.com', name: 'Alice' }, 'b@example.com'],
  cc: 'manager@example.com',
  bcc: ['audit@myapp.com'],
  replyTo: 'no-reply@myapp.com',
  subject: 'Ticket #1234 updated',
  text: '…',
  headers: { 'X-Priority': '1', 'X-Ticket-Id': '1234' },
});
```

### Check settings before sending

```ts
import { verifyConnection, SmtpError } from 'react-native-smtp-mailer-next';

try {
  await verifyConnection({ host: 'smtp.office365.com', port: 587, security: 'starttls', username, password });
  // Server reachable, TLS OK, credentials accepted
} catch (e) {
  if (e instanceof SmtpError && e.code === 'E_AUTH') alert('Wrong username or password');
}
```

### Gmail / Outlook with OAuth2 (XOAUTH2)

```ts
await sendMail({
  host: 'smtp.gmail.com',
  port: 465,
  security: 'ssl',
  authMethod: 'xoauth2',
  username: 'you@gmail.com',
  password: accessToken, // the OAuth2 access token, e.g. from @react-native-google-signin
  // scope needed: https://mail.google.com/
  ...message,
});
```

### Error handling

```ts
import { sendMail, SmtpError } from 'react-native-smtp-mailer-next';

try {
  await sendMail(options);
} catch (e) {
  if (e instanceof SmtpError) {
    switch (e.code) {
      case 'E_AUTH':       /* bad credentials / app password needed */ break;
      case 'E_CONNECTION': /* host unreachable, wrong port, offline */ break;
      case 'E_TIMEOUT':    /* server too slow */ break;
      case 'E_TLS':        /* certificate problem or wrong `security` for this port */ break;
      case 'E_SEND':       /* sender/recipient rejected by the server */ break;
      case 'E_ATTACHMENT': /* file not found / invalid base64 */ break;
      case 'E_INVALID_OPTIONS': /* invalid input, caught before any network call */ break;
    }
  }
}
```

## API

### `sendMail(options: SendMailOptions): Promise<SendMailResult>`

**Connection options** (`SmtpConfig`)

| Option | Type | Default | Description |
|---|---|---|---|
| `host` | `string` | **required** | SMTP server, e.g. `smtp.gmail.com` |
| `port` | `number` | 465 / 587 / 25 | Depends on `security` |
| `security` | `'ssl' \| 'starttls' \| 'none'` | `ssl` if port is 465, else `starttls` | `ssl` = implicit TLS. `starttls` = upgrade a plain connection and **fail if the server can't**. `none` = no encryption |
| `username` | `string` | – | Leave out to send without auth |
| `password` | `string` | – | Password, app password, or OAuth2 access token |
| `authMethod` | `'auto' \| 'plain' \| 'login' \| 'xoauth2'` | `auto` | `auto` picks PLAIN or LOGIN from what the server advertises |
| `timeout` | `number` (ms) | `30000` | Connect/read/write timeout |
| `allowInvalidCertificates` | `boolean` | `false` | Accept self-signed certificates. **Development only.** |
| `clientHostname` | `string` | `localhost` | Name sent in `EHLO` |

**Message options** (`MailMessage`)

| Option | Type | Description |
|---|---|---|
| `from` | `MailAddress` | **Required.** `'a@b.com'`, `'Name <a@b.com>'` or `{ address, name }` |
| `to` / `cc` / `bcc` | `MailAddress \| MailAddress[]` | At least one recipient in total |
| `replyTo` | `MailAddress` | |
| `subject` | `string` | **Required.** Unicode and emoji are supported |
| `text` | `string` | Plain-text body |
| `html` | `string` | HTML body. If `text` is also set, both are sent as multipart/alternative |
| `attachments` | `MailAttachment[]` | `{ path }` or `{ data, name }`, with optional `name` and `mimeType` |
| `headers` | `Record<string, string>` | Extra headers |

You must provide `text`, `html`, or both.

**Result**: `{ messageId: string; accepted: string[] }`

### `verifyConnection(config: SmtpConfig): Promise<true>`

Connects, negotiates TLS and authenticates, then disconnects without sending anything.

### `sendMailLegacy(options): Promise<{ status: 'SUCCESS', messageId, accepted }>`

Accepts the old `react-native-smtp-mailer` options, so you can migrate without changing your call sites:

```diff
- import RNSmtpMailer from 'react-native-smtp-mailer';
+ import { sendMailLegacy } from 'react-native-smtp-mailer-next';

- RNSmtpMailer.sendMail({
+ sendMailLegacy({
    mailhost: 'smtp.gmail.com',
    port: '465',
    ssl: true,
    username: 'me@gmail.com',
    password: 'app-password',
    fromName: 'Me',
    recipients: 'a@x.com,b@x.com',
    bcc: ['c@x.com'],
    subject: 'Subject',
    htmlBody: '<h1>Hi</h1>',
    attachmentPaths: [path],
    attachmentNames: ['report.pdf'],
  });
```

After migrating, remove the old package and run `pod install` again. This also removes the MailCore2 dependency.

## Common providers

| Provider | Host | Port / security | Notes |
|---|---|---|---|
| Gmail | `smtp.gmail.com` | 465 `ssl` or 587 `starttls` | Needs 2-Step Verification and an [App Password](https://myaccount.google.com/apppasswords), or XOAUTH2 |
| Outlook / Microsoft 365 | `smtp.office365.com` | 587 `starttls` | SMTP AUTH must be enabled for the mailbox |
| Yahoo | `smtp.mail.yahoo.com` | 465 `ssl` | App password |
| iCloud | `smtp.mail.me.com` | 587 `starttls` | App-specific password |
| Zoho | `smtp.zoho.com` | 465 `ssl` | |
| SendGrid | `smtp.sendgrid.net` | 587 `starttls` | username `apikey`, password = API key |
| Mailgun | `smtp.mailgun.org` | 587 `starttls` | |
| Amazon SES | `email-smtp.<region>.amazonaws.com` | 587 `starttls` | SMTP credentials from the SES console |

## ⚠️ Security note

Credentials in your JS bundle **can be extracted** by anyone who has your app. For production:

- Use credentials the **user** enters (for example, a mail client or a "send from my account" feature), **or**
- Use OAuth2 access tokens (`authMethod: 'xoauth2'`), **or**
- Use a restricted, send-only SMTP account or API key (SendGrid, SES, Mailgun) that you can rotate.

Never ship your personal mailbox password inside an app.

## Example app

The [`example/`](example) folder contains an app that covers every feature: provider presets, connection test, HTML and attachments.

```sh
git clone https://github.com/Rohit687/react-native-smtp-mailer-next.git
cd react-native-smtp-mailer-next
yarn                      # installs the library and the example

# Optional: a local SMTP server that saves received mail as .eml files.
# No real account needed. Choose the "Local test" preset in the app.
yarn example smtp-sink    # listens on port 2525

yarn example ios          # or: yarn example android
```

The local preset uses `localhost` on the iOS simulator and `10.0.2.2` on the Android emulator.

## How it works

- **iOS** has a small native SMTP client (RFC 5321) built on `NSURLSessionStreamTask`. It covers implicit TLS, STARTTLS via `startSecureConnection`, and AUTH PLAIN/LOGIN/XOAUTH2. It also includes a MIME builder: RFC 2047 encoded headers, base64 bodies, multipart/alternative and mixed, and dot-stuffing. No CocoaPods dependencies are added.
- **Android** uses `com.sun.mail:android-mail`, which runs on a background thread pool.
- JS validates and normalizes every option before calling native code. This catches invalid input early and blocks header injection (CR/LF in addresses, subject and headers).

## Troubleshooting

- **`E_AUTH` with Gmail:** regular passwords no longer work. Use an App Password or XOAUTH2.
- **`E_TLS` / handshake errors:** the `security` value doesn't match the port. Use 465 with `ssl` and 587 with `starttls`.
- **`E_CONNECTION` on the Android emulator with a local server:** use `10.0.2.2`, not `localhost`.
- **"doesn't seem to be linked":** run `pod install`, rebuild the app, and make sure the New Architecture is enabled. Expo Go is not supported.
- **Release build crashes on Android:** the library ships consumer R8 rules. If you use custom ProGuard settings, keep `javax.mail.**`, `com.sun.mail.**` and `javax.activation.**`.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Run `yarn test`, `yarn typecheck` and `yarn lint` before opening a PR.

## License

MIT © Rohit Modi
