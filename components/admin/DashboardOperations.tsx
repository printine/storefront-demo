'use client';
import Link from 'next/link';
import {useEffect,useState} from 'react';
import {RefreshCw} from 'lucide-react';
import {adminRequest} from '@/lib/admin/auth-client';
import {useAdminReadOnly,useAdminCanWrite} from './AdminAccess';
import type {AttentionResult,ProfitResult,ProfitPeriod} from '@/lib/operations';
import {minorMoney} from '@/lib/email-notifications';
import styles from './DashboardOperations.module.css';
export function DashboardOperations(){const readOnly=useAdminReadOnly();return readOnly?null:<MerchantOperations/>;}
function MerchantOperations(){
 const canWrite=useAdminCanWrite(),[period,setPeriod]=useState<ProfitPeriod>('7d'),[data,setData]=useState<{attention:AttentionResult;profit:ProfitResult|null}|null>(null),[error,setError]=useState(''),[refresh,setRefresh]=useState(0),[busy,setBusy]=useState(false),[notice,setNotice]=useState('');
 useEffect(()=>{let active=true;const controller=new AbortController();adminRequest<{attention:AttentionResult;profit:ProfitResult|null}>(`/dashboard/operations?period=${period}`,{signal:controller.signal}).then(value=>{if(active){setData(value);setError('');}}).catch(()=>{if(active)setError('Operational records could not be loaded.');});return()=>{active=false;controller.abort();};},[period,refresh]);
 useEffect(()=>{const timer=window.setInterval(()=>{if(document.visibilityState==='visible')setRefresh(value=>value+1);},60000);return()=>window.clearInterval(timer);},[]);
 async function reconcile(){setBusy(true);setNotice('');try{const result=await adminRequest<{queued:number}>('/dashboard/operations',{method:'POST',body:JSON.stringify({action:'reconcile_financials'})});setNotice(`${result.queued} paid orders queued for financial reconciliation.`);}catch{setNotice('Financial reconciliation could not be queued.');}finally{setBusy(false);}}
 const profit=data?.profit?.period===period?data.profit:null;const value=(amount:number|null|undefined)=>amount===null||amount===undefined?'Pending':minorMoney(amount,'USD');
 return <>
  {data?.attention.printineConnected===false?<div className={styles.connectionNotice} role="status"><div><strong>Printine is not connected</strong><p>{canWrite?'Connect your App API key to import Printine products and manage fulfillment.':'Ask a store owner or admin to connect a Printine App API key.'}</p></div><Link className="btn" href="/admin/settings/printine">{canWrite?'Connect Printine':'View API connection'} →</Link></div>:null}
  <div className={styles.layout}>
  <section className={`panel ${styles.attention}`} aria-label="Needs Attention"><div className="panel-heading"><h2>Needs Attention</h2><button className="btn" aria-label="Refresh operational records" onClick={()=>setRefresh(value=>value+1)}><RefreshCw size={14}/></button></div>
   {error?<p className={styles.error} role="alert">{error}</p>:!data?<p className={styles.empty}>Loading operational records…</p>:<><div className={styles.items}>{data.attention.items.map(item=><Link href={item.href} key={item.key} className={styles.item} data-active={item.count>0} title={item.detail}><span className={`${styles.dot} ${styles[item.severity]}`} aria-label={item.severity}/><span>{item.label}<small>{!item.count?'No current alerts':item.severity==='warning'?'Warning':item.severity==='failure'?'Actionable failure':'Action needed'} · {item.unit}</small></span><strong>{item.count}</strong><span aria-hidden="true">›</span></Link>)}</div><p className={styles.note}>{data.attention.distinctOrders} distinct orders need review. Each order appears in one priority group; products, events and accounts are separate counts.</p></>}
  </section>
  {canWrite?<section className={`panel ${styles.profit}`} aria-label="Gross Profit"><div className="panel-heading"><h2>Gross Profit</h2><div className={styles.periods} aria-label="Financial period">{(['today','7d','30d'] as const).map(key=><button key={key} className={period===key?styles.selected:''} aria-pressed={period===key} onClick={()=>setPeriod(key)}>{key==='today'?'Today':key}</button>)}</div></div>
   {!profit?<p className={styles.empty}>{error||'Loading financial records…'}</p>:<div className={styles.financialBody}><div className={styles.profitValue}><strong>{profit.grossProfitMinor===null?'—':value(profit.grossProfitMinor)}</strong><span>{profit.grossMarginPercent===null?'Margin pending':`${profit.grossMarginPercent.toFixed(1)}% gross margin`}</span></div>
    <dl className={styles.rows}><div><dt>Successful customer payments</dt><dd>{value(profit.revenueMinor)}</dd></div><div><dt>Confirmed customer refunds</dt><dd>{value(profit.refundsMinor)}</dd></div><div><dt>Confirmed Printine costs</dt><dd>{value(profit.printineCostsMinor)}</dd></div><div><dt>Stripe processing fees</dt><dd>{value(profit.stripeFeesMinor)}</dd></div><div><dt>Other recorded direct costs</dt><dd>{value(profit.otherCostsMinor)}</dd></div><div><dt>Orders included</dt><dd>{profit.orders} · {profit.completeOrders} complete</dd></div></dl>
    {profit.incomplete.length?<div className={styles.incomplete}><strong>Incomplete financial data</strong>{profit.incomplete.map(item=><span key={item.reason}>{item.reason} · {item.orders} orders</span>)}</div>:!profit.orders?<p className={styles.note}>No successful customer payments in this period. Demo checkouts without customer payment are excluded.</p>:null}
    {profit.incomplete.length? <details className={styles.currency}><summary>Confirmed amounts by currency</summary>{Object.entries(profit.confirmedByCurrency).map(([currency,amounts])=><p key={currency}>{currency}: payments {minorMoney(amounts.revenue,currency)}, refunds {minorMoney(amounts.refunds,currency)}, Printine {minorMoney(amounts.printine,currency)}, fees {minorMoney(amounts.fees,currency)}, other {minorMoney(amounts.other,currency)}</p>)}</details>:null}
    <p className={styles.note}>Sandbox financial records · paid-order cohort · UTC. Later confirmed refunds and costs are included. No estimated prices or retail exchange rates are used.</p><button className="btn" disabled={busy} onClick={()=>void reconcile()}>{busy?'Queuing…':'Refresh financial records'}</button>{notice?<p className={styles.note} role="status">{notice}</p>:null}
   </div>}
  </section>:null}
 </div></>;
}
