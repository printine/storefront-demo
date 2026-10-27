import type { EmailConfig } from '../email-notifications';
import type { EmailSecrets } from './email-settings';
export type EmailMessage={id:string;to:string;subject:string;text:string;html:string};
export class EmailDeliveryError extends Error {constructor(public code:string,public retryable=false,public uncertain=false){super(code);}}
export type EmailProvider=(config:EmailConfig,secrets:EmailSecrets,message:EmailMessage)=>Promise<string>;
/** Extend only with trusted adapters that declare their own delivery/idempotency semantics. */
export const emailProviders:Record<EmailConfig['provider'],EmailProvider>={
 async resend(config,secrets,message){
  let response:Response;try{response=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:`Bearer ${secrets.resendKey}`,'content-type':'application/json','idempotency-key':message.id},body:JSON.stringify({from:`${JSON.stringify(config.fromName)} <${config.fromEmail}>`,to:[message.to],...(config.replyTo?{reply_to:config.replyTo}:{}),subject:message.subject,text:message.text,html:message.html}),signal:AbortSignal.timeout(12000),redirect:'error'});}catch{throw new EmailDeliveryError('Email API connection unavailable.',true);}
  if(!response.ok){const failure=await response.json().catch(()=>null) as {name?:unknown}|null;const concurrent=response.status===409&&failure?.name==='concurrent_idempotent_requests';throw new EmailDeliveryError(response.status===429?'Email provider rate limited this delivery.':'Email provider rejected this delivery.',concurrent||response.status===429||response.status>=500);}
  const value=await response.json().catch(()=>null) as {id?:unknown}|null;if(typeof value?.id!=='string'||value.id.length>200)throw new EmailDeliveryError('Email provider response could not be verified.',true);return value.id;
 },
 async smtp(config,secrets,message){
  const nodemailer=await import('nodemailer');
  const transport=nodemailer.createTransport({host:config.smtpHost,port:config.smtpPort,secure:config.smtpPort===465,requireTLS:true,auth:{user:secrets.smtpUsername!,pass:secrets.smtpPassword!},tls:{rejectUnauthorized:true,servername:config.smtpHost},connectionTimeout:10000,greetingTimeout:10000,socketTimeout:15000,disableFileAccess:true,disableUrlAccess:true,logger:false,debug:false});
  try{const info=await transport.sendMail({from:{name:config.fromName,address:config.fromEmail},to:message.to,...(config.replyTo?{replyTo:config.replyTo}:{}),subject:message.subject,text:message.text,html:message.html,messageId:`<${message.id}@${config.fromEmail.split('@')[1]}>`});if(!info.accepted?.length)throw new EmailDeliveryError('SMTP acceptance could not be verified. Check provider logs before resending.',false,true);return String(info.messageId).slice(0,200);}
  catch(cause){if(cause instanceof EmailDeliveryError)throw cause;const error=cause as {responseCode?:number;code?:string};if(error.responseCode)throw new EmailDeliveryError('SMTP server rejected this delivery.',error.responseCode>=400&&error.responseCode<500);if(['EAUTH','ETLS','EDNS'].includes(error.code??''))throw new EmailDeliveryError('Check SMTP credentials, hostname and TLS configuration.');throw new EmailDeliveryError('SMTP delivery outcome is uncertain. Check provider logs before retrying.',false,true);}
  finally{transport.close();}
 }
};
