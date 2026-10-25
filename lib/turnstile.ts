export const TURNSTILE_PROTECTIONS=['customerLogin','customerRegistration','forgotPassword','adminLogin'] as const;
export type TurnstileProtection=typeof TURNSTILE_PROTECTIONS[number];
export type TurnstilePolicy=Record<TurnstileProtection,boolean>;
export const TURNSTILE_ACTIONS=['customer_login','customer_registration','forgot_password','admin_login','customer_google','settings_test'] as const;
export type TurnstileAction=typeof TURNSTILE_ACTIONS[number];
export type TurnstileEnvironment='development'|'production';
export const defaultTurnstilePolicy=():TurnstilePolicy=>({customerLogin:true,customerRegistration:true,forgotPassword:true,adminLogin:false});
export type PublicTurnstileConfig={required:boolean;action:TurnstileAction;siteKey?:string;environment:TurnstileEnvironment;mode:'managed'};
export type TurnstileSettings={environment:TurnstileEnvironment;hostname:string;enabled:boolean;siteKey:string;protections:TurnstilePolicy;version:number;effective:boolean;savedAt:number|null;secretSource:'worker'|'database'|'none';secretHint:string|null;configured:boolean;validatedAt:number|null;recoveryReady:boolean;mode:'managed'};
