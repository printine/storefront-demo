import { AsyncLocalStorage } from 'node:async_hooks';

export class CredentialStorageError extends Error {
  constructor(message = 'Credential storage is unavailable. Check the server secret configuration.', public status = 503) { super(message); }
}
export const CREDENTIAL_BINDINGS = [
  'PRINTINE_CREDENTIAL_ENCRYPTION_KEY', 'PRINTINE_CREDENTIAL_PREVIOUS_KEYS', 'PRINTINE_CREDENTIAL_ACTIVE_KEY_VERSION', 'GOOGLE_CLIENT_ID', 'SMTP_HOST', 'SMTP_PORT',
  'TURNSTILE_SECRET_KEY', 'TURNSTILE_ADMIN_RECOVERY_KEY', 'PRINTINE_TURNSTILE_ENVIRONMENT',
  'PRINTINE_APP_API_KEY', 'PRINTINE_WEBHOOK_SECRET', 'GOOGLE_CLIENT_SECRET',
  'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'SMTP_USERNAME', 'SMTP_PASSWORD', 'RESEND_API_KEY',
] as const;
export type CredentialBinding = typeof CREDENTIAL_BINDINGS[number];
type BindingValue = string | { get(): Promise<string> } | undefined;
type Values = Partial<Record<CredentialBinding, string>>;
const contextKey = Symbol.for('printine.credential.bindings');
const shared = globalThis as typeof globalThis & { [contextKey]?: AsyncLocalStorage<Values> };
const context = shared[contextKey] ??= new AsyncLocalStorage<Values>();
/** Read only: no account API token or Secrets Store write permission is used. */
export async function withCredentialBindings<T>(bindings: Record<string, unknown>, work: () => Promise<T>): Promise<T> {
  const values: Values = {};
  await Promise.all(CREDENTIAL_BINDINGS.map(async name => {
    const binding = bindings[name] as BindingValue;
    if (binding === undefined || binding === null) return;
    try {
      const value = typeof binding === 'string' ? binding : await binding.get();
      if (typeof value !== 'string' || !value || value.length > 16384) throw new Error();
      values[name] = value;
    } catch { throw new CredentialStorageError(); }
  }));
  return context.run(values, work);
}
export function deploymentSecret(name: CredentialBinding) {
  const scoped = context.getStore();
  return scoped ? scoped[name] : process.env[name] || undefined;
}
export function deploymentManaged(names: readonly CredentialBinding[]) { return names.filter(name => Boolean(deploymentSecret(name))); }
export function assertDynamicCredential(name: CredentialBinding, changing: boolean) {
  if (changing && deploymentSecret(name)) throw new CredentialStorageError('This credential is managed by deployment. Update or remove its Worker Secret through the deployment configuration.', 409);
}
export function maskedCredential(value?: string) { return value ? value.length > 8 ? '••••' + value.slice(-4) : '••••••••' : null; }
