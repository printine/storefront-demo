import {runCheckoutFulfillmentJobs} from './checkout-fulfillment-jobs';
import {runFinancialJobs} from './financials';
import {runEmailJobs} from './email-outbox';
import {storedEmailSettings} from './email-settings';
import {getDb} from './db';
export async function runStoreBackgroundJobs(orderId?:string){
 try{await runCheckoutFulfillmentJobs(orderId);}catch{/* Fulfillment jobs keep their own persisted outcome. */}
 await runNotificationBackgroundJobs();
}
export async function runNotificationBackgroundJobs(){
 try{await runFinancialJobs();}catch{/* Incomplete financial records stay explicitly pending. */}
 try{
  const saved=storedEmailSettings();
  if(saved.enabled&&saved.config.admin.low_wallet_balance&&saved.config.lowWalletThresholdMinor>0){
   const db=getDb(),prior=db.prepare("SELECT checked_at FROM notification_alert_states WHERE key='wallet-poll'").get() as {checked_at:number}|undefined;
   if(!prior||Date.now()-prior.checked_at>=300000){db.prepare(`INSERT INTO notification_alert_states VALUES('wallet-poll',0,1,?) ON CONFLICT(key) DO UPDATE SET checked_at=excluded.checked_at`).run(Date.now());
    const {fulfillmentAccount}=await import('./printine-fulfillment');await fulfillmentAccount(1,{balanceOnly:true}).catch(()=>{});
   }
  }
  await runEmailJobs();
 }catch{/* Email delivery cannot fail a successful order or payment. */}
}
