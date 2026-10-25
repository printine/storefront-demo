import {readFileSync} from 'node:fs';
import {createRequire,Module} from 'node:module';
import {dirname,resolve} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import ts from 'typescript';
export function createModelVersionFixture(t) {
 const db=new DatabaseSync(':memory:');db.exec(readFileSync('db/schema.sql','utf8'));t.after(()=>db.close());
 db.prepare(`INSERT INTO store_products(id,source_kind,customization_mode,source_id,source_version,source_model_id,source_app_id,source_environment,title,description,slug,status,options_json,tags_json,created_at,updated_at)
 VALUES('product','model','full_custom','model',2,'model','app','development','Merchant title','Merchant description','custom-slug','published',?, '["keep"]',1,1)`).run(JSON.stringify([{name:'Size',values:[{value:'One',colorHex:'#AABBCC'}]}]));
 db.exec(`INSERT INTO store_product_variants(id,product_id,source_variant_id,title,option_values_json,sku,price_cents,compare_at_cents,status,sort_order)
 VALUES('variant','product','remote','Merchant spec','{"Size":"One"}','MY-SKU',1000,1500,'active',0);
 INSERT INTO store_product_media_preferences VALUES('product','{"order":["source:view:front"],"hidden":["source:cover"]}');`);
 db.prepare(`INSERT INTO customization_drafts(id,owner_kind,owner_id,product_id,variant_id,model_id,model_version,app_id,environment,placement_ids_json,design_reference_json,revision,created_at,updated_at)
 VALUES('draft','guest','buyer','product','variant','model',2,'app','development','["front"]',?,3,1,1)`).run(JSON.stringify({sourceVariantId:'remote',modelId:'model',modelVersion:2,design_data:{front:{objects:[{type:'text',text:'Old design'}]}}}));
 db.exec(`INSERT INTO demo_orders(id,order_no,access_token_hash,idempotency_key,email,address_json,items_json,subtotal_cents,shipping_cents,total_cents,shipping_method,created_at)
 VALUES('order','ORDER-1','hash','key','qa@example.invalid','{}','[{"modelVersion":2,"sku":"MY-SKU","price":10}]',1000,0,1000,'standard',1);`);
 const v2={id:'model',version:2,name:'Original model',variants:[{id:'remote',name:'One',optionValues:{Size:'One'},salePrice:42,saleCurrency:'CNY'}],
 placements:[{id:'front',code:'front',name:'Front',widthMm:100,heightMm:50,maskAssetId:null}],views:[{id:'front-view',name:'Front',sourceAssetId:null,layers:[]}],media:[{id:'view:front',role:'view',type:'image',mime:'image/webp',name:'Old',version:2}]};
 const state={connection:{connected:true,appId:'app',environment:'development',scopes:['assets:read'],apiBaseUrl:'https://api.printine.dev'},latest:3,
 versions:{2:v2,3:{...structuredClone(v2),version:3,name:'New model',media:[{id:'view:new',role:'view',type:'image',mime:'image/webp',name:'New',version:3}]}},available:true,requests:[],afterRead:()=>{}};
 class PrintineApiError extends Error{constructor(message,status){super(message);this.status=status;}}
 const modules=new Map();
 function load(file) {
  if(modules.has(file))return modules.get(file).exports;
  const mod=new Module(file);modules.set(file,mod);const require=createRequire(file);
  mod.require=id=>{
   if(!id.startsWith('.')&&!id.startsWith('@/'))return require(id);
   const path=id.startsWith('@/')?resolve(id.slice(2)+'.ts'):resolve(dirname(file),id+'.ts');
   if(path===resolve('lib/server/db.ts'))return {getDb:()=>db};
   if(path===resolve('lib/server/printine.ts'))return {connectionStatus:()=>({...state.connection}),PrintineApiError,printineRequest:async path=>{
    state.requests.push(path);if(state.response)return state.response(path);if(!state.available)throw new PrintineApiError('Model withdrawn',state.failureStatus??404);
    const url=new URL(path,'https://api.printine.dev');let data;
    if(url.pathname.endsWith('/manifest')){data=state.versions[Number(url.searchParams.get('version'))];if(!data)throw new PrintineApiError('Missing published snapshot',404);}
    else if(url.pathname==='/v1/models/model')data={...state.versions[state.latest],publishedVersion:state.latest};
    else if(url.pathname.includes('/assets/'))return new Response(new Uint8Array([1,2]),{headers:{'content-type':'image/png'}});
    else if(url.pathname.includes('/media/'))return new Response(new Uint8Array([1,2]),{headers:{'content-type':'image/webp'}});
    else throw new Error('Unexpected request '+path);
    const response=Response.json(data);state.afterRead(path);return response;
   }};
   return load(path);
  };
  mod._compile(ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,file);
  return mod.exports;
 }
 const upgrade=load(resolve('lib/server/model-version-upgrade.ts')),products=load(resolve('lib/server/products.ts')),media=load(resolve('lib/server/product-media.ts')),context=load(resolve('lib/server/customization.ts'));
 return {db,state,load,upgrade,products,media,context,owner:{kind:'guest',id:'buyer'}};
}
