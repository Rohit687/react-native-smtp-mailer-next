#!/usr/bin/env node
/**
 * Tiny local SMTP server for testing the example app without real credentials.
 * No dependencies. Plain-text only (use security: 'none' in the app).
 *
 *   node scripts/smtp-sink.js [--port 2525] [--out ./received] [--reject-auth]
 *
 * Accepts any AUTH PLAIN / LOGIN credentials (unless --reject-auth) and saves
 * each received message as an .eml file. iOS simulator: host "localhost".
 * Android emulator: host "10.0.2.2".
 */
const net = require('net');
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : def;
};
const PORT = Number(opt('--port', 2525));
const OUT = path.resolve(opt('--out', path.join(__dirname, 'received')));
const REJECT_AUTH = args.includes('--reject-auth');
fs.mkdirSync(OUT, { recursive: true });

let counter = 0;

net
  .createServer((socket) => {
    const id = ++counter;
    const log = (dir, line) => console.log(`[${id}] ${dir} ${line}`);
    const send = (line) => {
      log('S:', line);
      socket.write(line + '\r\n');
    };
    let buffer = '';
    let state = 'cmd'; // cmd | data | auth-login-user | auth-login-pass
    let data = [];
    let envelope = { from: null, to: [] };

    send('220 localhost smtp-sink ready');

    socket.on('data', (chunk) => {
      buffer += chunk.toString('binary');
      let idx;
      while ((idx = buffer.indexOf('\r\n')) >= 0) {
        const line = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        handle(line);
      }
    });
    socket.on('error', () => {});

    function handle(line) {
      if (state === 'data') {
        if (line === '.') {
          state = 'cmd';
          const file = path.join(OUT, `${Date.now()}-${id}.eml`);
          fs.writeFileSync(file, data.join('\r\n') + '\r\n', 'binary');
          console.log(
            `[${id}] saved ${file} (from ${envelope.from} to ${envelope.to.join(', ')})`
          );
          data = [];
          envelope = { from: null, to: [] };
          return send('250 OK queued');
        }
        data.push(line.startsWith('..') ? line.slice(1) : line);
        return;
      }
      log(
        'C:',
        /^AUTH|^[A-Za-z0-9+/=]{8,}$/.test(line) ? line.slice(0, 11) + '…' : line
      );
      if (state === 'auth-login-user') {
        state = 'auth-login-pass';
        return send('334 UGFzc3dvcmQ6');
      }
      if (state === 'auth-login-pass') {
        state = 'cmd';
        return send(
          REJECT_AUTH
            ? '535 5.7.8 Authentication failed'
            : '235 2.7.0 Authenticated'
        );
      }
      const [verb] = line.split(' ');
      switch (verb.toUpperCase()) {
        case 'EHLO':
          socket.write(
            '250-localhost\r\n250-AUTH PLAIN LOGIN\r\n250-8BITMIME\r\n250 SIZE 52428800\r\n'
          );
          return log('S:', '250 (EHLO capabilities)');
        case 'HELO':
          return send('250 localhost');
        case 'AUTH': {
          const mech = (line.split(' ')[1] || '').toUpperCase();
          if (mech === 'PLAIN')
            return send(
              REJECT_AUTH
                ? '535 5.7.8 Authentication failed'
                : '235 2.7.0 Authenticated'
            );
          if (mech === 'LOGIN') {
            state = 'auth-login-user';
            return send('334 VXNlcm5hbWU6');
          }
          return send('504 Unrecognized authentication type');
        }
        case 'MAIL':
          envelope.from = (line.match(/<([^>]*)>/) || [])[1];
          return send('250 OK');
        case 'RCPT':
          envelope.to.push((line.match(/<([^>]*)>/) || [])[1]);
          return send('250 OK');
        case 'DATA':
          state = 'data';
          return send('354 End data with <CR><LF>.<CR><LF>');
        case 'RSET':
          envelope = { from: null, to: [] };
          return send('250 OK');
        case 'NOOP':
          return send('250 OK');
        case 'QUIT':
          send('221 Bye');
          return socket.end();
        default:
          return send('502 Command not implemented');
      }
    }
  })
  .listen(PORT, () => {
    console.log(`smtp-sink listening on port ${PORT}, saving mail to ${OUT}`);
  });
