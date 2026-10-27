import { enforceTurnstile, publicTurnstileConfig, turnstileFailure, TurnstileError } from '@/lib/server/turnstile';
import { validMutation } from '@/lib/server/http';
import { appAuthBody } from '@/lib/server/app-auth-http';
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { beginGoogleSignIn, GOOGLE_STATE_COOKIE, safeReturnTo } from "@/lib/server/google-auth";
import { publicOrigin } from "@/lib/server/integrations";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  try { if(publicTurnstileConfig('customer_google').required)throw new TurnstileError('Use the protected Google sign-in button on the account page.'); } catch(cause){return turnstileFailure(cause);}
  const origin = request.nextUrl.origin;
  try {
    const { url, cookie, maxAge } = await beginGoogleSignIn(origin, safeReturnTo(request.nextUrl.searchParams.get("returnTo")));
    const response = NextResponse.redirect(url, 302);
    response.headers.set("Cache-Control", "no-store");
    response.cookies.set(GOOGLE_STATE_COOKIE, cookie, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/api/store/account/google", maxAge });
    return response;
  } catch {
    return NextResponse.redirect(new URL("/account?auth_error=unavailable", publicOrigin(origin)), 302);
  }
}

export async function POST(request:NextRequest){
 if(!validMutation(request))return turnstileFailure(new TurnstileError('Invalid request.'));
 const body=await appAuthBody(request);if(!body||Object.keys(body).some(key=>!['returnTo','turnstileToken'].includes(key)))return turnstileFailure(new TurnstileError('Invalid sign-in request.',400));
 try{await enforceTurnstile(request,body,'customer_google');}catch(cause){return turnstileFailure(cause);}
 try{const {url,cookie,maxAge}=await beginGoogleSignIn(request.nextUrl.origin,safeReturnTo(typeof body.returnTo==='string'?body.returnTo:null));const response=NextResponse.json({url},{headers:{'Cache-Control':'no-store'}});response.cookies.set(GOOGLE_STATE_COOKIE,cookie,{httpOnly:true,secure:process.env.NODE_ENV==='production',sameSite:'lax',path:'/api/store/account/google',maxAge});return response;}
 catch{return NextResponse.json({error:'Google sign-in is not available right now.'},{status:503,headers:{'Cache-Control':'no-store'}});}
}
