export const TURNSTILE_PROTECTIONS=['customerLogin','customerRegistration','forgotPassword','adminLogin'] as const;
export type TurnstileProtection=typeof TURNSTILE_PROTECTIONS[number];
export type TurnstilePolicy=Record<TurnstileProtection,boolean>;
export const TURNSTILE_ACTIONS=['customer_login','customer_registration','forgot_password','admin_login','customer_google','settings_test'] as const;
export type TurnstileAction=typeof TURNSTILE_ACTIONS[number];
export type TurnstileEnvironment='development'|'production';
export const defaultTurnstilePolicy=():TurnstilePolicy=>({customerLogin:true,customerRegistration:true,forgotPassword:true,adminLogin:false});
export type PublicTurnstileConfig={required:boolean;action:TurnstileAction;siteKey?:string;environment:TurnstileEnvironment;mode:'managed'};
export type TurnstileSettings={environment:TurnstileEnvironment;hostname:string;enabled:boolean;siteKey:string;protections:TurnstilePolicy;version:number;effective:boolean;savedAt:number|null;secretSource:'worker'|'database'|'none';secretHint:string|null;configured:boolean;validatedAt:number|null;recoveryReady:boolean;mode:'managed'};

/** Only documented numeric provider codes may enter user-facing diagnostics. Never echo provider payloads. */
export function turnstileClientError(value:unknown,hostname?:string){
 const code=typeof value==='string'&&/^\d{6}$/.test(value)?value:'';
 const host=typeof hostname==='string'&&/^[a-z0-9.-]{1,253}$/i.test(hostname)?hostname:'this hostname';
 const suffix=code?` (Cloudflare code ${code})`:'';
 if(['110100','110110','400020'].includes(code))return `Cloudflare rejected this Site Key${suffix}. Check the Site Key in your Cloudflare Turnstile widget settings.`;
 if(code==='110200')return `This domain is not authorized for the Turnstile widget${suffix}. Add ${host} to the widget's allowed hostnames in Cloudflare.`;
 if(code==='400021')return `The Site Key does not match the Turnstile script region${suffix}. Check the widget and script configuration in Cloudflare.`;
 if(code==='400070')return `This Turnstile widget is disabled${suffix}. Enable the widget in Cloudflare before testing.`;
 if(['110600','110620'].includes(code))return `Cloudflare verification timed out${suffix}. Try again with a fresh verification.`;
 if(code==='200100')return `Cloudflare reported a clock or cache problem${suffix}. Check your device clock and browser cache, then try again.`;
 if(code==='200500')return `The Cloudflare verification frame could not load${suffix}. Check access to challenges.cloudflare.com and try again.`;
 if(/^[36]/.test(code))return `Cloudflare could not verify this browser${suffix}. Try an up-to-date browser and check browser or network restrictions.`;
 return `Cloudflare could not complete browser verification${suffix}. Check the widget configuration and browser or network restrictions, then try again.`;
}
