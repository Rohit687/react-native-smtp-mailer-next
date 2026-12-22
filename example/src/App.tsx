import { useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  sendMail,
  verifyConnection,
  SmtpError,
  type SmtpConfig,
  type SmtpSecurity,
} from 'react-native-smtp-mailer-next';

// A 1x1 red PNG, used to demo base64 attachments without any file-system library.
const RED_DOT_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';

// "Hello from an attachment!\n" as base64
const NOTES_TXT = 'SGVsbG8gZnJvbSBhbiBhdHRhY2htZW50IQo=';

type Preset = {
  label: string;
  host: string;
  port: string;
  security: SmtpSecurity;
};

const PRESETS: Preset[] = [
  { label: 'Gmail', host: 'smtp.gmail.com', port: '465', security: 'ssl' },
  {
    label: 'Outlook',
    host: 'smtp.office365.com',
    port: '587',
    security: 'starttls',
  },
  {
    label: 'Local test',
    // Android emulator reaches the host machine via 10.0.2.2
    host: Platform.OS === 'android' ? '10.0.2.2' : 'localhost',
    port: '2525',
    security: 'none',
  },
];

const SECURITY: SmtpSecurity[] = ['ssl', 'starttls', 'none'];

export default function App() {
  const [host, setHost] = useState(PRESETS[2]!.host);
  const [port, setPort] = useState(PRESETS[2]!.port);
  const [security, setSecurity] = useState<SmtpSecurity>('none');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [from, setFrom] = useState('sender@example.com');
  const [fromName, setFromName] = useState('SMTP Mailer Example');
  const [to, setTo] = useState('someone@example.com');
  const [subject, setSubject] = useState('Hello from React Native 👋');
  const [body, setBody] = useState(
    'This email was sent with react-native-smtp-mailer-next.'
  );
  const [useHtml, setUseHtml] = useState(true);
  const [attach, setAttach] = useState(true);
  const [busy, setBusy] = useState<null | 'verify' | 'send'>(null);
  const [log, setLog] = useState<{ ok: boolean; text: string }[]>([]);

  const append = (ok: boolean, text: string) =>
    setLog((l) => [
      { ok, text: `${new Date().toLocaleTimeString()}  ${text}` },
      ...l,
    ]);

  const config = (): SmtpConfig => ({
    host,
    port: Number(port) || undefined,
    security,
    username: username || undefined,
    password: password || undefined,
    timeout: 20000,
  });

  const describe = (e: unknown) =>
    e instanceof SmtpError ? `${e.code}: ${e.message}` : String(e);

  const onVerify = async () => {
    setBusy('verify');
    try {
      await verifyConnection(config());
      append(true, `Connected to ${host}:${port} (${security})`);
    } catch (e) {
      append(false, describe(e));
    } finally {
      setBusy(null);
    }
  };

  const onSend = async () => {
    setBusy('send');
    try {
      const result = await sendMail({
        ...config(),
        from: { address: from, name: fromName || undefined },
        to: to
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        subject,
        text: body,
        html: useHtml
          ? `<h2 style="color:#4f46e5">${subject}</h2><p>${body}</p><p><i>Sent from ${Platform.OS}</i></p>`
          : undefined,
        attachments: attach
          ? [
              { name: 'red-dot.png', data: RED_DOT_PNG, mimeType: 'image/png' },
              { name: 'notes.txt', data: NOTES_TXT },
            ]
          : undefined,
      });
      append(true, `Sent ${result.messageId} → ${result.accepted.join(', ')}`);
    } catch (e) {
      append(false, describe(e));
    } finally {
      setBusy(null);
    }
  };

  const applyPreset = (p: Preset) => {
    setHost(p.host);
    setPort(p.port);
    setSecurity(p.security);
  };

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <StatusBar barStyle="dark-content" />
      <ScrollView
        contentContainerStyle={styles.container}
        keyboardShouldPersistTaps="handled"
      >
        <Text style={styles.title}>SMTP Mailer</Text>

        <Text style={styles.section}>Server</Text>
        <View style={styles.row}>
          {PRESETS.map((p) => (
            <Chip
              key={p.label}
              label={p.label}
              active={host === p.host}
              onPress={() => applyPreset(p)}
            />
          ))}
        </View>
        <Field label="Host" value={host} onChangeText={setHost} />
        <Field
          label="Port"
          value={port}
          onChangeText={setPort}
          keyboardType="number-pad"
        />
        <View style={styles.row}>
          {SECURITY.map((s) => (
            <Chip
              key={s}
              label={s}
              active={security === s}
              onPress={() => setSecurity(s)}
            />
          ))}
        </View>
        <Field label="Username" value={username} onChangeText={setUsername} />
        <Field
          label="Password / app password"
          value={password}
          onChangeText={setPassword}
          secureTextEntry
        />

        <Text style={styles.section}>Message</Text>
        <Field
          label="From"
          value={from}
          onChangeText={setFrom}
          keyboardType="email-address"
        />
        <Field label="From name" value={fromName} onChangeText={setFromName} />
        <Field
          label="To (comma separated)"
          value={to}
          onChangeText={setTo}
          keyboardType="email-address"
        />
        <Field label="Subject" value={subject} onChangeText={setSubject} />
        <Field label="Body" value={body} onChangeText={setBody} multiline />
        <Toggle
          label="Also send HTML version"
          value={useHtml}
          onValueChange={setUseHtml}
        />
        <Toggle
          label="Attach sample files"
          value={attach}
          onValueChange={setAttach}
        />

        <View style={styles.row}>
          <Button
            label="Verify connection"
            onPress={onVerify}
            busy={busy === 'verify'}
            disabled={!!busy}
            secondary
          />
          <Button
            label="Send email"
            onPress={onSend}
            busy={busy === 'send'}
            disabled={!!busy}
          />
        </View>

        {log.length > 0 && <Text style={styles.section}>Log</Text>}
        {log.map((l, i) => (
          <Text
            key={i}
            testID={i === 0 ? 'last-log' : undefined}
            style={[styles.log, l.ok ? styles.ok : styles.err]}
          >
            {l.ok ? '✓ ' : '✗ '}
            {l.text}
          </Text>
        ))}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Field(
  props: React.ComponentProps<typeof TextInput> & { label: string }
) {
  const { label, multiline, ...rest } = props;
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        autoCapitalize="none"
        autoCorrect={false}
        style={[styles.input, multiline && styles.multiline]}
        multiline={multiline}
        placeholderTextColor="#9ca3af"
        {...rest}
      />
    </View>
  );
}

function Toggle(props: {
  label: string;
  value: boolean;
  onValueChange: (v: boolean) => void;
}) {
  return (
    <View style={[styles.row, styles.toggle]}>
      <Text style={styles.toggleLabel}>{props.label}</Text>
      <Switch value={props.value} onValueChange={props.onValueChange} />
    </View>
  );
}

function Chip(props: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={props.onPress}
      style={[styles.chip, props.active && styles.chipActive]}
    >
      <Text style={[styles.chipText, props.active && styles.chipTextActive]}>
        {props.label}
      </Text>
    </Pressable>
  );
}

function Button(props: {
  label: string;
  onPress: () => void;
  busy: boolean;
  disabled: boolean;
  secondary?: boolean;
}) {
  return (
    <Pressable
      onPress={props.onPress}
      disabled={props.disabled}
      style={[
        styles.button,
        props.secondary && styles.buttonSecondary,
        props.disabled && styles.disabled,
      ]}
    >
      {props.busy ? (
        <ActivityIndicator color={props.secondary ? '#4f46e5' : '#fff'} />
      ) : (
        <Text
          style={[
            styles.buttonText,
            props.secondary && styles.buttonTextSecondary,
          ]}
        >
          {props.label}
        </Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: '#f9fafb' },
  container: { padding: 20, paddingTop: 64, paddingBottom: 48 },
  title: { fontSize: 28, fontWeight: '700', color: '#111827' },
  section: {
    marginTop: 24,
    marginBottom: 8,
    fontSize: 13,
    fontWeight: '600',
    color: '#6b7280',
    textTransform: 'uppercase',
  },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 8 },
  field: { marginBottom: 10 },
  label: { fontSize: 13, color: '#374151', marginBottom: 4 },
  input: {
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#e5e7eb',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    color: '#111827',
  },
  multiline: { minHeight: 80, textAlignVertical: 'top' },
  toggle: { justifyContent: 'space-between', alignItems: 'center' },
  toggleLabel: { fontSize: 15, color: '#111827' },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#d1d5db',
    backgroundColor: '#fff',
  },
  chipActive: { backgroundColor: '#4f46e5', borderColor: '#4f46e5' },
  chipText: { color: '#374151' },
  chipTextActive: { color: '#fff' },
  button: {
    flex: 1,
    backgroundColor: '#4f46e5',
    borderRadius: 8,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 12,
  },
  buttonSecondary: { backgroundColor: '#eef2ff' },
  buttonText: { color: '#fff', fontWeight: '600', fontSize: 15 },
  buttonTextSecondary: { color: '#4f46e5' },
  disabled: { opacity: 0.6 },
  log: {
    fontSize: 13,
    marginBottom: 6,
    fontFamily: Platform.select({ ios: 'Menlo', default: 'monospace' }),
  },
  ok: { color: '#047857' },
  err: { color: '#b91c1c' },
});
