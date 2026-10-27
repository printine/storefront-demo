import {createHash,randomBytes} from 'node:crypto';
// Existing provider regression fixtures begin after successful step-up. End-to-end proof checks live in credential-storage.test.mjs.
export function credentialGrantHeaders(db,role,scope,session=role){
 if(!['owner','admin'].includes(role))return {};
 const token=randomBytes(32).toString('base64url'),hash=value=>createHash('sha256').update(value).digest('hex'),now=Math.floor(Date.now()/1000);
 db.prepare('INSERT INTO admin_credential_authorizations(token_hash,user_id,session_hash,scope,expires_at,created_at) VALUES(?,?,?,?,?,?)').run(hash(token),role,hash(session),scope,now+180,now);
 return {'x-printine-credential-authorization':token};
}
