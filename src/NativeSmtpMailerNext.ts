import { TurboModuleRegistry, type TurboModule } from 'react-native';

// `Object` maps to NSDictionary (iOS) / ReadableMap (Android) in every
// New Architecture codegen version (unlike CodegenTypes, which needs RN 0.81+).

export interface Spec extends TurboModule {
  /**
   * Sends an email. `options` is a normalized `SendMailOptions` object
   * (see `src/types.ts`); validation happens in JS before this is called.
   */
  sendMail(options: Object): Promise<Object>;

  /**
   * Connects, negotiates TLS and authenticates (if credentials are given),
   * then disconnects without sending anything.
   */
  verify(options: Object): Promise<boolean>;
}

export default TurboModuleRegistry.get<Spec>('SmtpMailerNext');
