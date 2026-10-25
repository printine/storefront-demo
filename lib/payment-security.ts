/** Safe payment-security status returned by the admin API. Times are Unix seconds. */
export type PaymentSecurityStatus = {
  protectionRequired: boolean;
  policyVersion: number;
  authenticatorEnabled: boolean;
  recoveryCodesRemaining: number;
  pendingSetup: boolean;
  updatedAt: number | null;
};

/** Returned once after an authenticated enrollment request; never persist in browser storage. */
export type AuthenticatorEnrollment = { secret: string; otpAuthUri: string; expiresAt: number };
export type SecuritySettingsResult = { status: PaymentSecurityStatus; recoveryCodes?: string[] };
