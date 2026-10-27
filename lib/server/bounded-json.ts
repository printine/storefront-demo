import {EmailSettingsError} from './email-settings';
export async function boundedJson(request:Request,limit=16384):Promise<Record<string,unknown>>{
 if(!request.headers.get('content-type')?.startsWith('application/json')||!request.body)throw new EmailSettingsError('Send a JSON request.');
 const reader=request.body.getReader(),chunks:Uint8Array[]=[];let size=0;
 try{while(true){const part=await reader.read();if(part.done)break;size+=part.value.byteLength;if(size>limit){void reader.cancel().catch(()=>{});throw new EmailSettingsError('Request is too large.',413);}chunks.push(part.value);}
 const value:unknown=JSON.parse(Buffer.concat(chunks).toString('utf8'));if(!value||typeof value!=='object'||Array.isArray(value))throw Error();return value as Record<string,unknown>;
 }catch(cause){if(cause instanceof EmailSettingsError)throw cause;throw new EmailSettingsError('Invalid JSON request.');}finally{reader.releaseLock();}
}
