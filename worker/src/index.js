import { Hono } from 'hono';
import { MongoClient } from 'mongodb';
import { XMLParser } from 'fast-xml-parser';
import { ARTICLE_LOCATIONS, SAHARSA_BLOCKS, canonicalLocation, classifyLocation } from '../../location.js';
import { AiDraftWorkflowError, createWorkerAiDraft, editWorkerAiDraft, getPendingWorkerAiDraft, transitionWorkerAiDraft } from './ai-drafts.js';
import { GeminiApiError } from './gemini.js';

const app = new Hono();
const parser = new XMLParser({ ignoreAttributes:false, attributeNamePrefix:'@_', removeNSPrefix:true, processEntities:true, htmlEntities:true, isArray:(name)=>['item','entry'].includes(name) });
const schemaReady=new Set();
const blocks=SAHARSA_BLOCKS;
const categories=['सहरसा','राजनीति','अपराध','शिक्षा','रोजगार','स्वास्थ्य','खेल','व्यापार','गांव की खबरें','सरकारी योजनाएं','बिहार','देश','मौसम','अन्य'];
const sensitive=/अपराध|हत्या|दुर्घटना|आरोप|बलात्कार|चोरी|पुलिस|राजनीति|घायल|मौत|मृत्यु|crime|death|accident|allegation/i;
const now=()=>new Date();
const aiDraftOut=d=>d?{id:d._id,articleId:d.articleId,provider:d.provider,model:d.model,draft:d.draft,status:d.status,createdAt:d.createdAt,updatedAt:d.updatedAt}:null;
function aiDraftError(c,error){if(error instanceof GeminiApiError){if(error.retryAfter&&/^\d{1,5}$/.test(error.retryAfter))c.header('Retry-After',error.retryAfter);return json(c,{error:error.message,code:error.code,retryAfter:error.retryAfter},error.status)}if(error instanceof AiDraftWorkflowError)return json(c,{error:error.message},error.status);throw error}

const safeErrorCodes=new Set(['ETIMEDOUT','ECONNREFUSED','ECONNRESET','ENOTFOUND','EAI_AGAIN','ENETUNREACH','EHOSTUNREACH','ERR_TLS_CERT_ALTNAME_INVALID','CERT_HAS_EXPIRED']);
function safeMongoFailure(error){const raw=String(error?.message||''),causeCode=error?.code||error?.cause?.code,code=safeErrorCodes.has(causeCode)?causeCode:undefined,names=new Set(['MongoServerSelectionError','MongoNetworkError','MongoParseError','MongoServerError','MongoRuntimeError','MongoTopologyClosedError','Error']),name=names.has(error?.name)?error.name:'MongoError';let reason='mongo_connection_failed',safeMessage='MongoDB connection failed';if(/proxy request failed, cannot connect to the specified address/i.test(raw)){reason='cloudflare_disallowed_destination';safeMessage='proxy request failed, cannot connect to the specified address'}else if(/querysrv|enotfound|eai_again|no addresses found|dns/i.test(raw)){reason='dns_resolution_failed';safeMessage='MongoDB DNS resolution failed'}else if(/econnrefused/i.test(raw)){reason='connection_refused';safeMessage='MongoDB TCP connection refused'}else if(/etimedout|timed out/i.test(raw)){reason='connection_timeout';safeMessage='MongoDB connection timed out'}else if(/econnreset/i.test(raw)){reason='connection_reset';safeMessage='MongoDB TCP connection reset'}else if(/authentication failed|bad auth/i.test(raw)){reason='authentication_failed';safeMessage='MongoDB authentication failed'}else if(/certificate|tls/i.test(raw)){reason='tls_failure';safeMessage='MongoDB TLS connection failed'}return {name,code,reason,message:safeMessage}}
async function getDb(env){const client=new MongoClient(env.MONGODB_URI,{maxPoolSize:1,minPoolSize:0,serverSelectionTimeoutMS:6000,maxIdleTimeMS:20000});await client.connect();return {client,db:client.db(env.MONGODB_DB||'saharsa_news')}}
app.use('/api/*',async(c,next)=>{if(!c.env.MONGODB_URI)return c.json({error:'MONGODB_URI secret is not configured.'},503);let client;try{const conn=await getDb(c.env);client=conn.client;c.set('db',conn.db);await bootstrap(conn.db,c.env.MONGODB_URI);await next()}catch(e){console.error('worker_request_failed',safeMongoFailure(e));return c.json({error:'Service temporarily unavailable.'},503)}finally{if(client)await client.close().catch(()=>{})}});
const dbOf=c=>c.get('db');
const clean=s=>String(s||'').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim();
export const safeRemoteUrl=u=>{const h=u.hostname.toLowerCase();return ['http:','https:'].includes(u.protocol)&&!u.username&&!u.password&&!['localhost','localhost.localdomain','::1','[::1]'].includes(h)&&!h.endsWith('.local')&&!h.endsWith('.internal')&&!/^127\./.test(h)&&!/^10\./.test(h)&&!/^192\.168\./.test(h)&&!/^169\.254\./.test(h)&&!/^172\.(1[6-9]|2\d|3[01])\./.test(h)&&!/^\[?(fc|fd|fe80):/i.test(h)};
export { classifyLocation };
const values=value=>Array.isArray(value)?value:value===undefined||value===null?[]:[value];
const feedText=value=>typeof value==='string'?value:typeof value?.['#text']==='string'?value['#text']:typeof value?.['#cdata']==='string'?value['#cdata']:'';
export function safeImageUrl(value,baseUrl=''){
  let url;
  try{url=new URL(String(value||'').trim(),baseUrl||undefined)}catch{return ''}
  const hostname=url.hostname.replace(/^\[|\]$/g,'').toLowerCase().replace(/\.$/,'');
  if(!['http:','https:'].includes(url.protocol)||url.username||url.password||!hostname||hostname==='localhost'||hostname.endsWith('.localhost')||hostname.endsWith('.local')||hostname.endsWith('.internal'))return '';
  if(hostname.includes(':')||/^\d+(?:\.\d+){0,3}$/.test(hostname))return '';
  url.hash='';
  return url.href;
}
function imageFromHtml(value,baseUrl){
  const html=feedText(value).replace(/&amp;/gi,'&').replace(/&quot;/gi,'"').replace(/&#39;|&apos;/gi,"'");
  for(const match of html.matchAll(/<img\b([^>]*)>/gi)){
    const src=match[1].match(/\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const url=safeImageUrl(src?.[1]||src?.[2]||src?.[3],baseUrl);
    if(url)return url;
  }
  return '';
}
function itemLink(item,baseUrl){
  for(const link of values(item?.link)){
    const value=typeof link==='string'?link:link?.['@_href']||link?.['#text'];
    const safe=safeImageUrl(value,baseUrl);
    if(safe)return safe;
  }
  return '';
}
export function extractFeedImage(item,baseUrl=''){
  const articleUrl=itemLink(item,baseUrl)||baseUrl,candidates=[];
  for(const key of ['content','media:content'])for(const media of values(item?.[key]))if(media&&typeof media==='object'){
    const type=String(media['@_type']||''),medium=String(media['@_medium']||'').toLowerCase();
    if((type&&!/^image\//i.test(type))||(medium&&medium!=='image'))continue;
    const url=media['@_url']||media['@_href'];
    if(url)candidates.push(url);
  }
  for(const key of ['thumbnail','media:thumbnail'])for(const media of values(item?.[key]))if(media&&typeof media==='object'){
    const url=media['@_url']||media['@_href'];
    if(url)candidates.push(url);
  }
  for(const enclosure of values(item?.enclosure))if(enclosure&&typeof enclosure==='object'&&/^image\//i.test(String(enclosure['@_type']||''))){
    const url=enclosure['@_url']||enclosure['@_href'];
    if(url)candidates.push(url);
  }
  for(const link of values(item?.link))if(link&&typeof link==='object'){
    const type=String(link['@_type']||''),rel=String(link['@_rel']||'').toLowerCase();
    if(/^image\//i.test(type)||rel==='image'||(rel==='enclosure'&&/^image\//i.test(type))){
      const url=link['@_href']||link['@_url'];
      if(url)candidates.push(url);
    }
  }
  for(const candidate of candidates){const url=safeImageUrl(candidate,articleUrl);if(url)return url}
  for(const key of ['description','summary','encoded','content']){
    for(const html of values(item?.[key])){
      const url=imageFromHtml(html,articleUrl);
      if(url)return url;
    }
  }
  return '';
}
export function parseFeedItems(xml,baseUrl=''){
  const parsed=parser.parse(xml),items=parsed?.rss?.channel?.item||parsed?.feed?.entry||[];
  return values(items).map(item=>({...item,featuredImage:extractFeedImage(item,baseUrl)}));
}
const slug=s=>`${String(s).toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu,'-').replace(/^-|-$/g,'').slice(0,75)||'news'}-${crypto.randomUUID().slice(0,8)}`;
const articleOut=a=>a?{id:a._id,title:a.title,slug:a.slug,body:a.body,summary:a.summary||'',seoTitle:a.seoTitle||'',seoDescription:a.seoDescription||'',sourceUrl:a.sourceUrl||'',sourceName:a.sourceName||'',featuredImage:a.featuredImage||'',category:a.category,location:a.location,status:a.status,verified:Boolean(a.verified),createdAt:a.createdAt,updatedAt:a.updatedAt,publishedAt:a.publishedAt||null}:null;
const json=(c,data,status=200)=>c.json(data,status);

async function hashPassword(password,saltHex){const salt=saltHex?Uint8Array.from(saltHex.match(/.{2}/g).map(x=>parseInt(x,16))):crypto.getRandomValues(new Uint8Array(16));const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(password),'PBKDF2',false,['deriveBits']);const bits=await crypto.subtle.deriveBits({name:'PBKDF2',salt,iterations:210000,hash:'SHA-256'},key,256);return {salt:[...salt].map(x=>x.toString(16).padStart(2,'0')).join(''),hash:[...new Uint8Array(bits)].map(x=>x.toString(16).padStart(2,'0')).join('')}}
const safeEqual=(a,b)=>{if(a.length!==b.length)return false;let d=0;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);return d===0};
async function digest(s){const b=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s));return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join('')}
function cookie(c){return (c.req.header('Cookie')||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('sn_session='))?.slice(11)||''}
function setSession(c,token){c.header('Set-Cookie',`sn_session=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${token?43200:0}`)}
async function currentUser(c){const token=cookie(c);if(!token)return null;const row=await dbOf(c).collection('sessions').findOne({_id:await digest(token),expiresAt:{$gt:now()}});return row?.user||null}
const auth=async(c,next)=>{const user=await currentUser(c);if(!user)return json(c,{error:'लॉगिन आवश्यक है।'},401);c.set('user',user);await next()};
const roles=(...r)=>async(c,next)=>{const user=c.get('user')||await currentUser(c);if(!user)return json(c,{error:'लॉगिन आवश्यक है।'},401);if(!r.includes(user.role))return json(c,{error:'इस कार्रवाई की अनुमति नहीं है।'},403);c.set('user',user);await next()};
async function audit(db,user,action,entity,entityId,details={}){await db.collection('audit_logs').insertOne({_id:crypto.randomUUID(),userId:user?.id||null,action,entity,entityId,details,createdAt:now()})}
async function bootstrap(db,uri){if(schemaReady.has(uri))return;await Promise.all([db.collection('users').createIndex({email:1},{unique:true}),db.collection('articles').createIndex({slug:1},{unique:true}),db.collection('articles').createIndex({status:1,publishedAt:-1}),db.collection('articles').createIndex({sourceKey:1},{unique:true,sparse:true}),db.collection('news_sources').createIndex({url:1},{unique:true}),db.collection('sessions').createIndex({expiresAt:1},{expireAfterSeconds:0}),db.collection('automation_jobs').createIndex({createdAt:-1})]);schemaReady.add(uri)}
app.get('/',c=>json(c,{service:'saharsa-news-api',health:'/api/health'}));
app.get('/api/health',c=>json(c,{status:'ok',database:'mongodb-atlas',time:now().toISOString()}));
app.get('/api/config',async c=>{const db=dbOf(c),active=await db.collection('news_sources').countDocuments({enabled:true});return json(c,{siteName:c.env.SITE_NAME||'Saharsa News',tagline:'सहरसा की हर खबर, सबसे पहले।',locations:blocks,articleLocations:ARTICLE_LOCATIONS,categories,integrations:{rss:Boolean(active),ai:Boolean(c.env.GEMINI_API_KEY),cloudinary:Boolean(c.env.CLOUDINARY_CLOUD_NAME&&c.env.CLOUDINARY_API_KEY&&c.env.CLOUDINARY_API_SECRET),facebook:false,instagram:false}})});

app.get('/api/auth/me',async c=>{const user=await currentUser(c),setupRequired=!user&&!(await dbOf(c).collection('users').estimatedDocumentCount());return json(c,{user,setupRequired})});
app.post('/api/auth/setup',async c=>{const db=dbOf(c);await bootstrap(db);if(await db.collection('users').estimatedDocumentCount())return json(c,{error:'प्रारंभिक admin पहले से बनाया गया है।'},409);const b=await c.req.json(),email=String(b.email||'').trim().toLowerCase(),password=String(b.password||'');if(!/^\S+@\S+\.\S+$/.test(email)||password.length<12)return json(c,{error:'सही email और कम से कम 12 अक्षरों का password दें।'},400);const pass=await hashPassword(password);const user={id:crypto.randomUUID(),email,role:'SUPER_ADMIN'};try{await db.collection('users').insertOne({_id:'initial-admin-setup',id:user.id,email,passwordHash:pass.hash,passwordSalt:pass.salt,role:user.role,createdAt:now()})}catch(error){if(error?.code===11000)return json(c,{error:'प्रारंभिक admin पहले से बनाया गया है।'},409);throw error}const token=crypto.randomUUID()+crypto.randomUUID();await db.collection('sessions').insertOne({_id:await digest(token),user,expiresAt:new Date(Date.now()+43200000)});setSession(c,token);await audit(db,user,'initial_admin_created','user',user.id);return json(c,{user},201)});
app.post('/api/auth/login',async c=>{const db=dbOf(c),b=await c.req.json(),email=String(b.email||'').trim().toLowerCase(),password=String(b.password||''),window=Math.floor(Date.now()/900000),id=await digest(`${c.req.header('CF-Connecting-IP')||'unknown'}:${email}:${window}`),attempt=await db.collection('auth_attempts').findOne({_id:id});if(attempt?.count>=10)return json(c,{error:'बहुत अधिक प्रयास। 15 मिनट बाद पुनः प्रयास करें।'},429);const user=await db.collection('users').findOne({email});let valid=false;if(user){const computed=await hashPassword(password,user.passwordSalt);valid=safeEqual(computed.hash,user.passwordHash)}if(!valid){await db.collection('auth_attempts').updateOne({_id:id},{$inc:{count:1},$set:{expiresAt:new Date(Date.now()+900000)}},{upsert:true});return json(c,{error:'Email या password सही नहीं है।'},401)}const token=crypto.randomUUID()+crypto.randomUUID(),sessionUser={id:user.id||user._id,email:user.email,role:user.role};await db.collection('sessions').insertOne({_id:await digest(token),user:sessionUser,expiresAt:new Date(Date.now()+43200000)});setSession(c,token);await audit(db,sessionUser,'login','user',sessionUser.id);return json(c,{user:sessionUser})});
app.post('/api/auth/logout',auth,async c=>{const db=dbOf(c),user=c.get('user'),token=cookie(c);await db.collection('sessions').deleteOne({_id:await digest(token)});await audit(db,user,'logout','user',user.id);setSession(c,'');return c.body(null,204)});

app.get('/api/dashboard',auth,async c=>{const db=dbOf(c),[total,today,pending,published,sources,failedJobs,settings]=await Promise.all([db.collection('articles').countDocuments(),db.collection('articles').countDocuments({createdAt:{$gte:new Date(new Date().setUTCHours(0,0,0,0))}}),db.collection('articles').countDocuments({status:{$in:['NEW','NEEDS_VERIFICATION','VERIFIED']}}),db.collection('articles').countDocuments({status:'PUBLISHED'}),db.collection('news_sources').countDocuments({enabled:true}),db.collection('automation_jobs').countDocuments({state:'FAILED'}),db.collection('settings').findOne({_id:'automation'})]);return json(c,{total,today,pending,published,sources,failedJobs,automation:settings?.enabled?'सक्रिय':'रुका हुआ'})});
app.get('/api/articles',auth,async c=>{const db=dbOf(c),page=Math.max(1,Number(c.req.query('page'))||1),limit=Math.min(100,Math.max(1,Number(c.req.query('limit'))||25)),filter={};for(const key of ['status','category','location'])if(c.req.query(key))filter[key]=c.req.query(key);const [total,items]=await Promise.all([db.collection('articles').countDocuments(filter),db.collection('articles').find(filter).sort({createdAt:-1}).skip((page-1)*limit).limit(limit).toArray()]);return json(c,{items:items.map(articleOut),page,limit,total})});
app.post('/api/articles',auth,async c=>{const db=dbOf(c),b=await c.req.json(),title=clean(b.title),body=clean(b.body),category=String(b.category||'सहरसा'),location=canonicalLocation(b.location||blocks[0]),imageValue=String(b.featuredImage||'').trim(),featuredImage=safeImageUrl(imageValue);if(title.length<5||body.length<20)return json(c,{error:'शीर्षक और कम से कम 20 अक्षरों का विवरण आवश्यक है।'},400);if(!categories.includes(category)||!location||!ARTICLE_LOCATIONS.includes(location))return json(c,{error:'अमान्य category या location।'},400);if(imageValue&&!featuredImage)return json(c,{error:'फीचर इमेज के लिए सार्वजनिक HTTP(S) URL आवश्यक है।'},400);const doc={_id:crypto.randomUUID(),title,slug:slug(title),body,summary:String(b.summary||''),seoTitle:String(b.seoTitle||''),seoDescription:String(b.seoDescription||''),featuredImage,sourceUrl:String(b.sourceUrl||''),sourceName:String(b.sourceName||'स्थानीय डेस्क'),category,location,status:sensitive.test(`${title} ${body}`)?'NEEDS_VERIFICATION':'NEW',verified:false,authorId:c.get('user').id,createdAt:now(),updatedAt:now()};await db.collection('articles').insertOne(doc);await audit(db,c.get('user'),'article_created','article',doc._id,{status:doc.status});return json(c,articleOut(doc),201)});
app.patch('/api/articles/:id',auth,roles('SUPER_ADMIN','ADMIN','EDITOR'),async c=>{
  const db=dbOf(c),b=await c.req.json(),id=c.req.param('id'),old=await db.collection('articles').findOne({_id:id});
  if(!old)return c.body(null,404);
  const activeAiDraft=await db.collection('ai_drafts').findOne({articleId:old._id,status:{$in:['NEEDS_EDITOR_REVIEW','APPROVING']}});
  if(activeAiDraft)return json(c,{error:'AI review के दौरान मूल खबर नहीं बदली जा सकती। पहले AI draft edit, approve या reject करें।'},409);
  if(old.aiDraftId&&!['SUPER_ADMIN','ADMIN'].includes(c.get('user').role))return json(c,{error:'AI-approved खबर में बदलाव के लिए Admin अनुमति जरूरी है।'},403);
  const allowed=['title','body','summary','seoTitle','seoDescription','category','location'],updates={};
  for(const k of allowed)if(b[k]!==undefined)updates[k]=k==='location'?canonicalLocation(b[k]):['title','body'].includes(k)?clean(b[k]):String(b[k]);
  if(b.featuredImage!==undefined){const value=String(b.featuredImage||'').trim(),image=safeImageUrl(value);if(value&&!image)return json(c,{error:'फीचर इमेज के लिए सार्वजनिक HTTP(S) URL आवश्यक है।'},400);updates.featuredImage=image}
  if(!Object.keys(updates).length)return json(c,{error:'कोई मान्य field नहीं मिला।'},400);
  if(updates.category&&!categories.includes(updates.category)||updates.location!==undefined&&(!updates.location||!ARTICLE_LOCATIONS.includes(updates.location)))return json(c,{error:'अमान्य category या location।'},400);
  updates.updatedAt=now();
  const result=await db.collection('articles').findOneAndUpdate({_id:id},{$set:updates},{returnDocument:'after'});
  if(!result)return c.body(null,404);
  await audit(db,c.get('user'),'article_updated','article',result._id,Object.keys(updates));
  return json(c,articleOut(result));
});
app.post('/api/articles/:id/status',auth,roles('SUPER_ADMIN','ADMIN','EDITOR'),async c=>{
  const db=dbOf(c),b=await c.req.json(),next=String(b.status||''),old=await db.collection('articles').findOne({_id:c.req.param('id')});
  if(!old)return c.body(null,404);
  if(!['VERIFIED','APPROVED','PUBLISHED','REJECTED'].includes(next))return json(c,{error:'अमान्य status।'},400);
  if(['APPROVED','PUBLISHED'].includes(next)){
    const activeDraft=await db.collection('ai_drafts').findOne({articleId:old._id,status:{$in:['NEEDS_EDITOR_REVIEW','APPROVING']}});
    if(activeDraft)return json(c,{error:'AI draft को Admin द्वारा review किए बिना खबर approve/publish नहीं हो सकती।'},422);
  }
  if(next==='APPROVED'&&sensitive.test(`${old.title} ${old.body}`)&&old.status!=='VERIFIED')return json(c,{error:'संवेदनशील खबर के लिए पहले संपादक द्वारा स्रोत और तथ्यों का verification जरूरी है।'},422);
  if(next==='APPROVED'&&old.status!=='VERIFIED')return json(c,{error:'पहले VERIFY करें।'},422);
  if(next==='PUBLISHED'&&old.status!=='APPROVED')return json(c,{error:'पहले APPROVE करें।'},422);
  if(next==='PUBLISHED'&&old.aiDraftId){
    const approvedDraft=await db.collection('ai_drafts').findOne({_id:old.aiDraftId,status:'APPROVED'});
    if(!approvedDraft)return json(c,{error:'AI draft के Admin approval के बाद ही खबर प्रकाशित हो सकती है।'},422);
  }
  const patch={status:next,updatedAt:now(),verified:['VERIFIED','APPROVED','PUBLISHED'].includes(next)||old.verified};
  if(next==='PUBLISHED')patch.publishedAt=now();
  const updated=await db.collection('articles').findOneAndUpdate({_id:old._id,status:old.status},{$set:patch},{returnDocument:'after'});
  if(!updated)return json(c,{error:'खबर की स्थिति बदल गई; रिफ्रेश करके फिर प्रयास करें।'},409);
  await audit(db,c.get('user'),`article_${next.toLowerCase()}`,'article',old._id);
  return json(c,articleOut(updated));
});
export async function executeBulkArticleAction({db,user,action,ids}){
  if(!['SUPER_ADMIN','ADMIN','EDITOR'].includes(user?.role))return {status:403,body:{error:'इस कार्रवाई की अनुमति नहीं है।'}};
  if(!['PUBLISHED','DELETE'].includes(action)||!Array.isArray(ids)||ids.length<1||ids.length>100||ids.some(id=>typeof id!=='string'||!id.trim()||id.trim().length>128)){
    return {status:400,body:{error:'वैध bulk action और 1 से 100 खबरों की सूची आवश्यक है।'}};
  }
  const results=[];
  for(const id of [...new Set(ids.map(value=>value.trim()))]){
    const row=await db.collection('articles').findOne({_id:id});
    if(!row){results.push({id,status:'FAILED',error:'खबर नहीं मिली।'});continue}
    if(action==='DELETE'){
      const deleted=await db.collection('articles').deleteOne({_id:id});
      if(!deleted.deletedCount){results.push({id,status:'FAILED',error:'खबर हटाने से पहले बदल गई।'});continue}
      await audit(db,user,'article_deleted','article',id,{bulk:true});
      results.push({id,status:'DELETED'});continue;
    }
    if(row.status!=='APPROVED'||!row.verified){results.push({id,status:'FAILED',error:'केवल सत्यापित और स्वीकृत खबर प्रकाशित की जा सकती है।'});continue}
    const activeDraft=await db.collection('ai_drafts').findOne({articleId:row._id,status:{$in:['NEEDS_EDITOR_REVIEW','APPROVING']}});
    if(activeDraft){results.push({id,status:'FAILED',error:'AI draft का Admin review पूरा नहीं हुआ है।'});continue}
    if(row.aiDraftId&&!(await db.collection('ai_drafts').findOne({_id:row.aiDraftId,status:'APPROVED'}))){
      results.push({id,status:'FAILED',error:'AI draft को Admin द्वारा approve करना जरूरी है।'});continue;
    }
    const publishedAt=now();
    const updated=await db.collection('articles').updateOne(
      {_id:id,status:'APPROVED',verified:true},
      {$set:{status:'PUBLISHED',publishedAt,updatedAt:publishedAt}}
    );
    if(!updated.matchedCount){results.push({id,status:'FAILED',error:'खबर की स्थिति बदल गई; रिफ्रेश करके फिर प्रयास करें।'});continue}
    await audit(db,user,'article_published','article',id,{bulk:true});
    results.push({id,status:'PUBLISHED'});
  }
  const successCount=results.filter(result=>result.status!=='FAILED').length;
  return {status:200,body:{action,results,successCount,failedCount:results.length-successCount}};
}
app.post('/api/articles/bulk',auth,roles('SUPER_ADMIN','ADMIN','EDITOR'),async c=>{
  const {action,ids}=await c.req.json();
  const result=await executeBulkArticleAction({db:dbOf(c),user:c.get('user'),action,ids});
  return json(c,result.body,result.status);
});
app.delete('/api/articles/:id',auth,roles('SUPER_ADMIN','ADMIN','EDITOR'),async c=>{const db=dbOf(c),id=c.req.param('id'),result=await db.collection('articles').deleteOne({_id:id});if(!result.deletedCount)return c.body(null,404);await audit(db,c.get('user'),'article_deleted','article',id);return c.body(null,204)});

app.get('/api/public/articles',async c=>{const db=dbOf(c),limit=Math.min(50,Math.max(1,Number(c.req.query('limit'))||20)),rows=await db.collection('articles').find({status:'PUBLISHED'}).sort({publishedAt:-1}).limit(limit).toArray();return json(c,rows.map(articleOut))});
app.get('/api/public/articles/:slug',async c=>{const a=await dbOf(c).collection('articles').findOne({slug:c.req.param('slug'),status:'PUBLISHED'});return a?json(c,articleOut(a)):json(c,{error:'खबर नहीं मिली।'},404)});

app.get('/api/sources',auth,async c=>{const rows=await dbOf(c).collection('news_sources').find().sort({createdAt:-1}).limit(100).toArray();return json(c,rows.map(x=>({id:x._id,name:x.name,url:x.url,type:x.type,enabled:x.enabled,reliability:x.reliability,lastSuccess:x.lastSuccess||null,lastError:x.lastError||null,createdAt:x.createdAt}))) });
app.post('/api/sources',auth,roles('SUPER_ADMIN','ADMIN'),async c=>{const db=dbOf(c),b=await c.req.json(),name=clean(b.name);let u;try{u=new URL(String(b.url))}catch{return json(c,{error:'वैध HTTP(S) URL आवश्यक है।'},400)}if(!name||!safeRemoteUrl(u))return json(c,{error:'सार्वजनिक HTTP(S) सोर्स URL आवश्यक है।'},400);const d={_id:crypto.randomUUID(),name,url:u.href,type:String(b.type||'RSS'),enabled:b.enabled!==false,reliability:Math.max(0,Math.min(100,Number(b.reliability)||50)),createdAt:now()};try{await db.collection('news_sources').insertOne(d)}catch{return json(c,{error:'यह source पहले से मौजूद है।'},409)}await audit(db,c.get('user'),'source_created','news_source',d._id);return json(c,{id:d._id,name:d.name,url:d.url,type:d.type,enabled:d.enabled,reliability:d.reliability},201)});
app.patch('/api/sources/:id',auth,roles('SUPER_ADMIN','ADMIN'),async c=>{const db=dbOf(c),b=await c.req.json(),enabled=Boolean(b.enabled),r=await db.collection('news_sources').updateOne({_id:c.req.param('id')},{$set:{enabled,updatedAt:now()}});if(!r.matchedCount)return c.body(null,404);await audit(db,c.get('user'),'source_updated','news_source',c.req.param('id'),{enabled});return json(c,{id:c.req.param('id'),enabled})});

export async function discover(db,env,sourceLimit=2,{fetchImpl=fetch}={}){const settings=await db.collection('settings').findOne({_id:'automation'});if(settings?.enabled===false)return {skipped:true,reason:'automation_paused'};const job={_id:crypto.randomUUID(),type:'RSS_DISCOVERY',state:'RUNNING',createdAt:now(),sourceCount:0,added:0,errors:[]};await db.collection('automation_jobs').insertOne(job);try{const sources=await db.collection('news_sources').find({enabled:true}).sort({lastSuccess:1}).limit(sourceLimit).toArray();for(const source of sources){job.sourceCount++;try{const sourceUrl=new URL(source.url);if(!safeRemoteUrl(sourceUrl))throw new Error('Blocked non-public source URL');const response=await fetchImpl(sourceUrl.href,{redirect:'error',headers:{'user-agent':'SaharsaNews/1.0 (+local news discovery)'},signal:AbortSignal.timeout(9000)});if(!response.ok)throw new Error(`HTTP ${response.status}`);const xml=(await response.text()).slice(0,60000),items=parseFeedItems(xml,source.url);for(const item of items.slice(0,8)){const title=clean(feedText(item.title)),body=clean(feedText(item.description)||feedText(item.summary)||feedText(item.encoded)||feedText(item.content)),link=itemLink(item,source.url);if(!title||body.length<15)continue;const classification=classifyLocation(`${title} ${body}`);if(!classification.relevant)continue;const sourceKey=await digest(`${source._id}:${link||title.toLocaleLowerCase('hi')}`);try{const doc={_id:crypto.randomUUID(),sourceKey,title,slug:slug(title),body:body.slice(0,2500),summary:'',featuredImage:safeImageUrl(item.featuredImage,link||source.url),sourceUrl:String(link||''),sourceName:source.name,category:classification.category,location:classification.location,status:'NEEDS_VERIFICATION',verified:false,createdAt:now(),updatedAt:now()};await db.collection('articles').insertOne(doc);await db.collection('raw_news').insertOne({_id:sourceKey,articleId:doc._id,sourceId:source._id,receivedAt:now(),publishedAt:item.pubDate||item.published||null});job.added++}catch(e){if(e.code!==11000)throw e}}await db.collection('news_sources').updateOne({_id:source._id},{$set:{lastSuccess:now(),lastError:null}})}catch(e){const message=String(e?.message||e).slice(0,240);job.errors.push({source:source.name,message});await db.collection('news_sources').updateOne({_id:source._id},{$set:{lastError:message}})}}job.state=job.errors.length?'PARTIAL':'SUCCEEDED';job.finishedAt=now();await db.collection('automation_jobs').updateOne({_id:job._id},{$set:job});return {jobId:job._id,added:job.added,sourceCount:job.sourceCount,errors:job.errors}}catch(e){await db.collection('automation_jobs').updateOne({_id:job._id},{$set:{state:'FAILED',error:String(e?.message||e).slice(0,250),finishedAt:now()}});throw e}}
app.post('/api/automation/discover',async c=>{if(!c.env.AUTOMATION_TOKEN||c.req.header('Authorization')!==`Bearer ${c.env.AUTOMATION_TOKEN}`)return json(c,{error:'unauthorized'},401);const r=await discover(dbOf(c),c.env,2);return json(c,r)});
app.get('/api/articles/:id/ai-draft',auth,roles('SUPER_ADMIN','ADMIN','EDITOR'),async c=>{
  const db=dbOf(c),article=await db.collection('articles').findOne({_id:c.req.param('id')});
  if(!article)return c.body(null,404);
  const record=await getPendingWorkerAiDraft(db,article._id);
  return record?json(c,aiDraftOut(record)):c.body(null,404);
});
app.post('/api/ai/draft/:id',auth,roles('SUPER_ADMIN','ADMIN','EDITOR'),async c=>{
  const db=dbOf(c),article=await db.collection('articles').findOne({_id:c.req.param('id')});
  if(!article)return c.body(null,404);
  if(!['NEW','VERIFIED','NEEDS_VERIFICATION','PENDING_REVIEW'].includes(article.status))return json(c,{error:'इस खबर की मौजूदा स्थिति में नया AI draft नहीं बनाया जा सकता।'},409);
  try{
    const record=await createWorkerAiDraft({db,article,env:c.env,user:c.get('user'),categories});
    return json(c,aiDraftOut(record),201);
  }catch(error){return aiDraftError(c,error)}
});
app.patch('/api/ai/drafts/:id',auth,roles('SUPER_ADMIN','ADMIN','EDITOR'),async c=>{
  const db=dbOf(c),record=await db.collection('ai_drafts').findOne({_id:c.req.param('id')});
  try{
    const updated=await editWorkerAiDraft({db,record,draft:(await c.req.json()).draft,categories,user:c.get('user')});
    return json(c,aiDraftOut(updated));
  }catch(error){return aiDraftError(c,error)}
});
app.post('/api/ai/drafts/:id/status',auth,roles('SUPER_ADMIN','ADMIN'),async c=>{
  const db=dbOf(c),record=await db.collection('ai_drafts').findOne({_id:c.req.param('id')});
  try{
    const result=await transitionWorkerAiDraft({db,record,status:String((await c.req.json()).status||''),user:c.get('user'),categories,sensitive});
    return json(c,{draft:aiDraftOut(result.draft),article:articleOut(result.article)});
  }catch(error){return aiDraftError(c,error)}
});
export async function createCloudinaryUploadSignature({cloudName,apiKey,apiSecret,timestamp=Math.floor(Date.now()/1000)}){
  const folder='saharsa-news',toSign=`folder=${folder}&timestamp=${timestamp}${apiSecret}`;
  const digest=await crypto.subtle.digest('SHA-1',new TextEncoder().encode(toSign));
  const signature=[...new Uint8Array(digest)].map(value=>value.toString(16).padStart(2,'0')).join('');
  return {cloudName,apiKey,timestamp,folder,signature};
}
app.post('/api/media/sign',auth,roles('SUPER_ADMIN','ADMIN','EDITOR'),async c=>{
  if(!c.env.CLOUDINARY_CLOUD_NAME||!c.env.CLOUDINARY_API_KEY||!c.env.CLOUDINARY_API_SECRET)return json(c,{error:'Cloudinary secrets are not configured.'},503);
  return json(c,await createCloudinaryUploadSignature({cloudName:c.env.CLOUDINARY_CLOUD_NAME,apiKey:c.env.CLOUDINARY_API_KEY,apiSecret:c.env.CLOUDINARY_API_SECRET}));
});
app.get('/api/automation/status',auth,async c=>{const db=dbOf(c),settings=await db.collection('settings').findOne({_id:'automation'}),jobs=await db.collection('automation_jobs').find().sort({createdAt:-1}).limit(20).toArray();return json(c,{enabled:settings?.enabled!==false,interval:'Worker Cron not configured',jobs:jobs.map(x=>({id:x._id,type:x.type,state:x.state,added:x.added,errors:x.errors,createdAt:x.createdAt,finishedAt:x.finishedAt}))})});
app.patch('/api/automation/control',auth,roles('SUPER_ADMIN','ADMIN'),async c=>{const enabled=Boolean((await c.req.json()).enabled),db=dbOf(c),user=c.get('user');await db.collection('settings').updateOne({_id:'automation'},{$set:{enabled,updatedAt:now(),updatedBy:user.id}},{upsert:true});await audit(db,user,enabled?'automation_resumed':'automation_paused','settings','automation');return json(c,{enabled})});
app.post('/api/ingest',auth,roles('SUPER_ADMIN','ADMIN','EDITOR'),async c=>json(c,await discover(dbOf(c),c.env,2)));
app.get('/api/audit',auth,roles('SUPER_ADMIN','ADMIN'),async c=>{const rows=await dbOf(c).collection('audit_logs').find().sort({createdAt:-1}).limit(Math.min(100,Number(c.req.query('limit'))||50)).toArray();return json(c,rows)});

app.get('/api/automation/jobs/:id',auth,roles('SUPER_ADMIN','ADMIN','EDITOR'),async c=>{const job=await dbOf(c).collection('automation_jobs').findOne({_id:c.req.param('id')});return job?json(c,job):c.body(null,404)});
app.onError((e,c)=>{console.error('unhandled_worker_error',safeMongoFailure(e));return c.json({error:'Unexpected service error.'},500)});
app.notFound(c=>c.json({error:'API route नहीं मिला।'},404));

export default {
  fetch:(request,env,ctx)=>app.fetch(request,env,ctx),
  async scheduled(_event,env,ctx){if(!env.MONGODB_URI){console.error('cron_skipped_missing_mongodb_uri');return}ctx.waitUntil((async()=>{let client;try{const conn=await getDb(env);client=conn.client;await bootstrap(conn.db,env.MONGODB_URI);await discover(conn.db,env,1)}catch(error){console.error('worker_cron_failed',safeMongoFailure(error))}finally{if(client)await client.close().catch(()=>{})}})())}
};
