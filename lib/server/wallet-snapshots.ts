import {getDb} from './db';
import {storedEmailSettings} from './email-settings';
import {safeQueueAdminNotification} from './email-outbox';
import {minorMoney} from '../email-notifications';
export function recordWalletSnapshot(identity:{appId?:string;workspaceId?:string;environment?:string},balance:{account_id:string;currency:string;available_minor:number|null}){
 if(!identity.appId||!identity.workspaceId||identity.environment!=='development'||balance.available_minor!==null&&(!Number.isSafeInteger(balance.available_minor)||balance.available_minor<0))return;
 const db=getDb();db.prepare(`INSERT INTO printine_wallet_snapshots VALUES(?,?,?,?,?,?,?) ON CONFLICT(app_id,workspace_id,environment) DO UPDATE SET account_id=excluded.account_id,currency=excluded.currency,available_minor=excluded.available_minor,refreshed_at=excluded.refreshed_at`).run(identity.appId,identity.workspaceId,identity.environment,balance.account_id,balance.currency,balance.available_minor,Date.now());
 try{const saved=storedEmailSettings();if(!saved.enabled||!saved.config.admin.low_wallet_balance||saved.config.lowWalletThresholdMinor<=0||saved.config.lowWalletCurrency!==balance.currency||balance.available_minor===null)return;
  const key=`wallet:${identity.appId}:${identity.workspaceId}:${identity.environment}:${balance.currency}`,active=balance.available_minor<saved.config.lowWalletThresholdMinor;
  const old=db.prepare('SELECT active,generation FROM notification_alert_states WHERE key=?').get(key) as {active:number;generation:number}|undefined;const generation=(old?.generation??0)+Number(active&&!old?.active);
  db.prepare(`INSERT INTO notification_alert_states VALUES(?,?,?,?) ON CONFLICT(key) DO UPDATE SET active=excluded.active,generation=excluded.generation,checked_at=excluded.checked_at`).run(key,active?1:0,generation,Date.now());
  if(active&&!old?.active)safeQueueAdminNotification('low_wallet_balance',`${key}:${generation}`,`Sandbox available balance: ${minorMoney(balance.available_minor,balance.currency)}.`, '/admin/wallet');
 }catch{/* Wallet reads never depend on notification configuration. */}
}
