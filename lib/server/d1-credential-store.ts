import { sealCredential,openCredential,credentialNeedsRotation } from './credential-crypto';
import { CredentialStorageError,deploymentSecret } from './credential-bindings';

// Structural types keep this adapter usable without bringing Cloudflare types into client code.
type Row={id:string;envelope:string;version:number;metadata_json:string;updated_at:number};
type Statement={bind(...values:unknown[]):Statement;first<T>():Promise<T|null>;all<T>():Promise<{results:T[]}>;run():Promise<{meta:{changes?:number}}>};
export type CredentialD1Database={prepare(sql:string):Statement};
/** Optional for D1-based forks. This app currently uses its existing Durable Object SQLite adapter. */
export class D1CredentialStore {
 constructor(private db:CredentialD1Database,private storeId:string){if(!/^[A-Za-z0-9_-]{1,100}$/.test(storeId))throw new CredentialStorageError();}
 private id(id:string){if(!/^[A-Za-z0-9_.:-]{1,100}$/.test(id))throw new CredentialStorageError('Invalid credential identifier.',400);return this.storeId+':'+id;}
 async read(id:string){const key=this.id(id),row=await this.db.prepare('SELECT * FROM secure_credentials WHERE id=?').bind(key).first<Row>();return row?{secret:row.envelope?await openCredential(row.envelope,'d1/'+key):null,version:row.version,metadata:JSON.parse(row.metadata_json)}:null;}
 async replace(id:string,secret:string,expectedVersion:number,metadata:{provider?:string;label?:string}={}){
  if(!deploymentSecret('PRINTINE_CREDENTIAL_ENCRYPTION_KEY'))throw new CredentialStorageError('A deployment-managed encryption key is required for D1 credentials.');
  if(!Number.isSafeInteger(expectedVersion)||expectedVersion<0||Object.entries(metadata).some(([key,value])=>!['provider','label'].includes(key)||typeof value!=='string'||value.length>100))throw new CredentialStorageError('Invalid credential metadata.',400);
  const key=this.id(id),encrypted=await sealCredential(secret,'d1/'+key);
  const result=expectedVersion===0?await this.db.prepare('INSERT OR IGNORE INTO secure_credentials(id,envelope,version,metadata_json,updated_at) VALUES(?,?,1,?,?)').bind(key,encrypted,JSON.stringify(metadata),Date.now()).run():await this.db.prepare('UPDATE secure_credentials SET envelope=?,version=version+1,metadata_json=?,updated_at=? WHERE id=? AND version=?').bind(encrypted,JSON.stringify(metadata),Date.now(),key,expectedVersion).run();
  if(result.meta.changes!==1)throw new CredentialStorageError('The credential changed. Reload before replacing it.',409);return {version:expectedVersion+1};
 }
 async remove(id:string,expectedVersion:number){if(!Number.isSafeInteger(expectedVersion)||expectedVersion<1)throw new CredentialStorageError('Invalid credential version.',400);const result=await this.db.prepare("UPDATE secure_credentials SET envelope='',version=version+1,metadata_json='{}',updated_at=? WHERE id=? AND version=?").bind(Date.now(),this.id(id),expectedVersion).run();if(result.meta.changes!==1)throw new CredentialStorageError('The credential changed. Reload before removing it.',409);}
 async rotate(){const rows=(await this.db.prepare('SELECT * FROM secure_credentials WHERE id GLOB ?').bind(this.storeId+':*').all<Row>()).results;const prepared:{row:Row;encrypted:string}[]=[];let rotated=0,conflicts=0;
  for(const row of rows){if(!row.envelope||!credentialNeedsRotation(row.envelope))continue;const context='d1/'+row.id,plain=await openCredential(row.envelope,context);prepared.push({row,encrypted:await sealCredential(plain,context)});}
  for(const {row,encrypted} of prepared){const result=await this.db.prepare('UPDATE secure_credentials SET envelope=?,version=version+1,updated_at=? WHERE id=? AND envelope=? AND version=?').bind(encrypted,Date.now(),row.id,row.envelope,row.version).run();if(result.meta.changes===1)rotated++;else conflicts++;}
  return {rotated,conflicts,complete:conflicts===0};
 }
}
