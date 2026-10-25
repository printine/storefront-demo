import {after,type NextRequest} from 'next/server';
import {adminRoute} from '@/lib/server/admin-route';
import {adminFromRequest} from '@/lib/server/auth';
import {error,json,validMutation} from '@/lib/server/http';
import {attentionSummary} from '@/lib/server/attention';
import {grossProfit,queueKnownFinancials} from '@/lib/server/financials';
import {runStoreBackgroundJobs} from '@/lib/server/store-background-jobs';
import {boundedJson} from '@/lib/server/bounded-json';
import type {ProfitPeriod} from '@/lib/operations';
export const runtime='nodejs';
function handleGET(request:NextRequest){
 const actor=adminFromRequest(request);if(!actor)return error('Sign in required.',401);if(actor.role==='viewer')return error('Merchant data is private.',403);
 const period=request.nextUrl.searchParams.get('period')??'7d';if(!['today','7d','30d'].includes(period))return error('Choose Today, 7d or 30d.');
 const financial=['owner','admin'].includes(actor.role);
 try{return json({attention:attentionSummary(financial),profit:financial?grossProfit(period as ProfitPeriod):null});}catch{return error('Operational records are unavailable. Try refreshing.',503);}
}
async function handlePOST(request:NextRequest){
 if(!validMutation(request))return error('Invalid request.',403);const actor=adminFromRequest(request);if(!actor)return error('Sign in required.',401);if(!['owner','admin'].includes(actor.role))return error('Owner or admin access required.',403);
 try{const body=await boundedJson(request,1024);if(body.action!=='reconcile_financials'||Object.keys(body).some(key=>key!=='action'))return error('Choose financial reconciliation.');const queued=queueKnownFinancials();after(()=>runStoreBackgroundJobs());return json({queued});}catch{return error('Financial reconciliation could not be queued.',503);}
}
export const GET=adminRoute(handleGET);export const POST=adminRoute(handlePOST);
