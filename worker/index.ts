interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  MEDIA_BUCKET?: R2Bucket;
  AI: { run(model:string,input:Record<string,any>): Promise<any> };
  ADMIN_EMAIL: string;
  ADMIN_PASSWORD: string;
  SESSION_SECRET: string;
  GEMINI_API_KEY?: string;
}
type Row = Record<string, any>;
const json = (data: unknown, status=200, headers: Record<string,string>={}) => new Response(JSON.stringify(data), {status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store",...headers}});
const fail = (message:string,status=400) => json({error:message},status);
async function readBody(request: Request): Promise<Record<string, any>> {
 const value: unknown = await request.json().catch(() => null);
 if (!value || typeof value !== "object" || Array.isArray(value)) return {};
 return value as Record<string, any>;
}

const clean = (v:unknown,n=2000) => typeof v==="string"?v.trim().slice(0,n):"";
const validUrl = (v:string) => { try { const u=new URL(v); return u.protocol==="https:"||u.protocol==="http:"; } catch { return false; } };
const id = () => crypto.randomUUID();
const now = () => new Date().toISOString();
const b64 = (bytes:Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
const unb64 = (s:string) => Uint8Array.from(atob(s.replace(/-/g,"+").replace(/_/g,"/")+"=".repeat((4-s.length%4)%4)),c=>c.charCodeAt(0));
async function sign(value:string, secret:string) {
 const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 return b64(new Uint8Array(await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(value))));
}
async function session(request:Request,env:Env) {
 const token=(request.headers.get("cookie")||"").split(";").map(x=>x.trim()).find(x=>x.startsWith("km_session="))?.slice(11);
 if(!token)return null;
 const [payload,sig]=token.split(".");
 if(!payload||!sig)return null;
 try { const raw=new TextDecoder().decode(unb64(payload)); if(await sign(payload,env.SESSION_SECRET)!==sig)return null; const s=JSON.parse(raw); return s.exp>Date.now()&&s.email===env.ADMIN_EMAIL?s:null; } catch { return null; }
}
async function requireAdmin(request:Request,env:Env) { return await session(request,env); }
const cookie=(value:string,maxAge:number)=>`km_session=${value}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAge}`;
async function all(db:D1Database,sql:string,...params:any[]) { const r=await db.prepare(sql).bind(...params).all(); return r.results as Row[]; }
async function first(db:D1Database,sql:string,...params:any[]) { return await db.prepare(sql).bind(...params).first<Row>(); }
function product(row:Row,origin:string) {
 const media=JSON.parse(row.media_json||"[]").map((m:Row)=>({...m,url:`${origin}/api/media/${encodeURIComponent(m.path)}`}));
 let pricingPlans:any[]=[];let displayPrice=row.price||"";
 try{const parsed=JSON.parse(displayPrice);if(Array.isArray(parsed)){pricingPlans=parsed;displayPrice="";}}catch{}
 return {id:row.id,name:row.name,category:row.category,description:row.description,price:displayPrice,currency:row.currency,pricingPlans,affiliateUrl:row.affiliate_url,published:!!row.published,clicks:row.clicks||0,featured:!!row.featured,salePrice:row.sale_price||"",dealLabel:row.deal_label||"",dealEndsAt:row.deal_ends_at||"",review_count:Number(row.review_count||0),average_rating:Number(row.average_rating||0),media,imageUrl:media[0]?.url||""};
}
async function mediaUpload(env:Env,input:any[],folder='products') {
 if(!env.MEDIA_BUCKET)throw new Error("Media storage is not enabled yet. Enable R2 and connect the MEDIA_BUCKET binding.");
 if(input.length>30)throw new Error("A product can have up to 30 photos/videos.");
 const totalEncoded=input.reduce((total,f)=>total+(typeof f.data==="string"?f.data.length:0),0);
 if(totalEncoded>60000000)throw new Error("Keep the total product media upload under 45 MB.");
 const out=[];
 for(const f of input) {
  const type=clean(f.type,100), allowed=["image/png","image/jpeg","image/webp","image/avif","image/gif","video/mp4","video/webm","video/quicktime"];
  if(!allowed.includes(type)||typeof f.data!=="string"||f.data.length>11200000)throw new Error("Unsupported media format or file too large. Use PNG/JPG/WebP or MP4/WebM/MOV up to 8 MB each.");
  const ext=({"image/png":"png","image/jpeg":"jpg","image/webp":"webp","image/avif":"avif","image/gif":"gif","video/mp4":"mp4","video/webm":"webm","video/quicktime":"mov"} as Record<string,string>)[type];
  const key=`${folder}/${Date.now()}-${id()}.${ext}`;
  const bytes=Uint8Array.from(atob(f.data),c=>c.charCodeAt(0));
  await env.MEDIA_BUCKET.put(key,bytes,{httpMetadata:{contentType:type}});
  out.push({path:key,type,name:clean(f.name,180),fit:f.fit==="cover"?"cover":"contain"});
 }
 return out;
}
type SeoPage = {title:string;description:string;heading:string;intro:string;sections:[string,string,string][]};
const seoPages:Record<string,SeoPage>={
 "/":{title:"K-M Promotions | Discover. Promote. Earn.",description:"Discover useful products, digital tools, curated offers and business promotion opportunities with K-M Promotions.",heading:"Discover useful products. Promote your business. Find new opportunities.",intro:"K-M Promotions is a digital discovery and promotion hub connecting shoppers, creators and businesses with useful products, practical digital tools, curated offers and brand-promotion opportunities.",sections:[["Discover products and offers","Explore published product listings, business tools and selected promotions. Review the available details and follow the provider link when you are ready to learn more." ,"/deals"],["Build a website with TemplateForge","Browse business-focused website design concepts for restaurants, salons, real estate, churches, fitness brands and online stores.","/templates"],["Create a stronger job application","Use JobReady to prepare a professional resume, tailor a cover letter and review a practical application checklist.","/jobready"],["Promote your business with K-M","Discuss sponsored placements, affiliate partnerships and promotional campaigns for your brand.","/advertise"]]},
 "/templates":{title:"TemplateForge Website Templates | K-M Promotions",description:"Explore TemplateForge website design concepts for restaurants, salons, real estate, churches, fitness businesses and online stores.",heading:"TemplateForge: website design concepts for growing businesses",intro:"Find a practical starting point for your next business website. TemplateForge showcases six visual website concepts designed around the needs of specific business categories, with previews and feature details to help you compare directions.",sections:[["Restaurant website concept","A warm, appetite-led layout for restaurants, cafés and food businesses, with menu highlights and clear enquiry or booking calls to action.","/advertise"],["Salon and beauty website concept","A polished presentation for salons, spas, barbers and independent beauty professionals, designed to showcase services and encourage appointments.","/advertise"],["Real estate, church, fitness and retail concepts","Explore focused layouts for property professionals, community organisations, gyms, trainers and product-led stores.","/advertise"],["Purchase and customisation enquiries","Review each concept and contact K-M to discuss purchase options, customisation and implementation. Checkout and secure downloads are not yet connected.","/advertise"]]},
 "/jobready":{title:"JobReady Resume & Cover Letter Builder | K-M Promotions",description:"Create a professional resume and tailored cover letter with JobReady. Use the live preview and ATS checklist to strengthen your job application.",heading:"JobReady: prepare a clearer, more confident job application",intro:"JobReady is a browser-based career toolkit for creating a professional resume and drafting a role-focused cover letter. Use the live preview to review your content as you work, then check the application tips before saving or printing.",sections:[["Build your resume","Add your contact details, professional summary, skills and work experience. Organise your information into a readable resume layout." ,"/jobready"],["Tailor your cover letter","Draft a cover letter for a target company and role. Adapt the message to the vacancy rather than relying on a generic application.","/jobready"],["Review the ATS checklist","Use the built-in checklist to spot missing contact details, experience information and useful keywords before submitting your application.","/jobready"],["Your information and privacy","Your resume and cover-letter entries are kept in your browser session. Avoid using a shared device and clear your entries when you have finished.","/jobready"]]},
 "/deals":{title:"Curated Deals & Affiliate Tools | K-M Promotions",description:"Discover curated business software, digital products and shopping offers from K-M Promotions. Check provider details and terms before purchasing.",heading:"Explore curated deals, digital tools and useful products",intro:"Browse the current K-M Promotions catalogue for selected business tools, digital products and shopping offers. Product information and availability are supplied by third-party providers and may change, so review the provider's latest details before making a purchase.",sections:[["Browse published offers","Explore the currently published catalogue and open an offer to review its description, available pricing information and destination provider.","/deals"],["Compare details before you buy","Check the provider's product page for current prices, delivery terms, subscriptions, eligibility and refund conditions. K-M does not control third-party checkout or fulfilment.","/deals"],["Affiliate disclosure","Some links are affiliate links. K-M Promotions may earn a commission from qualifying actions at no additional cost to you.","/deals"],["Have a question about an offer?","Contact K-M for general information about a listing or use the provider's own support channel for purchase, billing and product-support matters.","/advertise"]]},
 "/advertise":{title:"Advertise & Partner with K-M Promotions | Brand Campaigns",description:"Partner with K-M Promotions to discuss sponsored placements, affiliate partnerships, product features and promotional campaigns for your business.",heading:"Promote your business with K-M Promotions",intro:"Introduce your brand to the K-M Promotions audience through a potential sponsored placement, affiliate partnership, product feature or tailored promotional campaign. Share your goals and the team can review your enquiry.",sections:[["Sponsored placements","Enquire about featuring a product, service or brand across relevant K-M Promotions website placements.","/advertise"],["Affiliate partnerships","Discuss suitable affiliate programmes, product information, tracking arrangements and partnership requirements.","/advertise"],["Promotional campaigns","Outline your audience, campaign objective, preferred channel, timing and destination page so the proposal can be assessed.","/advertise"],["Send a partnership enquiry","Use the enquiry form on this page to share your business details and campaign idea. Submissions are reviewed and are not an automatic approval or guarantee of placement.","/advertise"]]}
};
function escapeHtml(value:string){return value.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;");}
async function routeSeoResponse(response:Response,path:string,origin:string):Promise<Response>{
 const page=seoPages[path];if(!page||!response.ok)return response;
 let html=await response.text();const canonical=new URL(path==="/" ? "/" : path,origin).toString();
 const fallback='<main id="seo-fallback"><header><h1>'+escapeHtml(page.heading)+'</h1><p>'+escapeHtml(page.intro)+'</p></header><nav aria-label="Main sections"><a href="/">Home</a> · <a href="/templates">TemplateForge</a> · <a href="/jobready">JobReady</a> · <a href="/deals">Deals and tools</a> · <a href="/advertise">Advertise</a></nav>'+page.sections.map(([heading,copy,href])=>'<section><h2>'+escapeHtml(heading)+'</h2><p>'+escapeHtml(copy)+'</p><a href="'+escapeHtml(href)+'">Learn more</a></section>').join("")+'</main>';
 html=html.replace(/<title>[^<]*<[/]title>/i,"<title>"+escapeHtml(page.title)+"</title>");
 html=html.replace(/<meta name="description" content="[^"]*"\s*[/]?>/i,'<meta name="description" content="'+escapeHtml(page.description)+'" />');
 html=html.replace(/<link rel="canonical" href="[^"]*"\s*[/]?>/i,'<link rel="canonical" href="'+escapeHtml(canonical)+'" />');
 html=html.replace(/<meta property="og:title" content="[^"]*"\s*[/]?>/i,'<meta property="og:title" content="'+escapeHtml(page.title)+'" />');
 html=html.replace(/<meta property="og:description" content="[^"]*"\s*[/]?>/i,'<meta property="og:description" content="'+escapeHtml(page.description)+'" />');
 html=html.replace(/<meta property="og:url" content="[^"]*"\s*[/]?>/i,'<meta property="og:url" content="'+escapeHtml(canonical)+'" />');
 html=html.replace(/<meta name="twitter:title" content="[^"]*"\s*[/]?>/i,'<meta name="twitter:title" content="'+escapeHtml(page.title)+'" />');
 html=html.replace(/<meta name="twitter:description" content="[^"]*"\s*[/]?>/i,'<meta name="twitter:description" content="'+escapeHtml(page.description)+'" />');
 html=html.replace(/<main id="seo-fallback">[\s\S]*?<[/]main>/i,fallback);
 const headers=new Headers(response.headers);headers.set("content-type","text/html; charset=utf-8");headers.set("cache-control","public, max-age=300");
 return new Response(html,{status:response.status,statusText:response.statusText,headers});
}
async function handle(request:Request,env:Env):Promise<Response> {
 const url=new URL(request.url), p=url.pathname, method=request.method;
 if(p==="/api/_healthcheck")return json({ok:true,service:"K-M Promotions & Affiliate Hub",database:"connected"});
 if(p==="/api/auth/me"&&method==="GET"){const s=await session(request,env);return json({user:s?{email:s.email}:null});}
 if(p==="/api/auth/login"&&method==="POST"){
  if(!env.ADMIN_PASSWORD||!env.SESSION_SECRET)return fail("Administrator sign-in is not configured yet.",503);
  const b = await readBody(request);
  const ip=request.headers.get("cf-connecting-ip")||"unknown";
  const cutoff=new Date(Date.now()-15*60*1000).toISOString();
  const attempts=await first(env.DB,"SELECT COUNT(*) AS total FROM auth_attempts WHERE ip=? AND created_at>?",ip,cutoff);
  if(Number(attempts?.total||0)>=8)return fail("Too many sign-in attempts. Try again in 15 minutes.",429);
  await env.DB.prepare("DELETE FROM auth_attempts WHERE created_at<?").bind(new Date(Date.now()-24*60*60*1000).toISOString()).run();
  const supplied=new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(clean(b.password,500))));
  const expected=new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(env.ADMIN_PASSWORD)));
  let mismatch=0; for(let i=0;i<supplied.length;i++) mismatch|=supplied[i]^expected[i];
  if(clean(b.email,254).toLowerCase()!==env.ADMIN_EMAIL.toLowerCase()||mismatch!==0){
   await env.DB.prepare("INSERT INTO auth_attempts(id,ip,created_at) VALUES(?,?,?)").bind(id(),ip,now()).run();
   return fail("Invalid administrator email or password.",401);
  }
  const payload=b64(new TextEncoder().encode(JSON.stringify({email:env.ADMIN_EMAIL,exp:Date.now()+8*60*60*1000})));
  const token=payload+"."+await sign(payload,env.SESSION_SECRET);
  return json({ok:true,user:{email:env.ADMIN_EMAIL}},200,{"set-cookie":cookie(token,8*60*60)});
 }
 if(p==="/api/auth/logout"&&method==="POST")return json({ok:true},200,{"set-cookie":cookie("",0)});
 const adminPath=p.startsWith("/api/admin/");
 const user=adminPath?await requireAdmin(request,env):null;
 if(adminPath&&!user)return fail("Administrator sign-in required.",401);
 if(p==="/api/campaigns"&&method==="GET"){
  const today=new Date().toISOString().slice(0,10);
  const rows=await all(env.DB,"SELECT id,name,channel,destination_url AS destinationUrl,start_date AS startDate,end_date AS endDate,notes FROM campaigns WHERE status='active' AND (start_date='' OR start_date<=?) AND (end_date='' OR end_date>=?) ORDER BY created_at DESC LIMIT 12",today,today);
  return json({campaigns:rows.map((row:any)=>{let notes=row.notes||"",media:any[]=[];try{if(notes.startsWith("KM_CAMPAIGN_MEDIA:")){const packed=JSON.parse(notes.slice(18));notes=packed.notes||"";media=Array.isArray(packed.media)?packed.media.map((m:any)=>({...m,url:url.origin+"/api/media/"+m.path})):[];}}catch{}return {...row,notes,media};})});
 }
 if(p==="/api/products"&&method==="GET"){
  const rows=await all(env.DB,"SELECT p.*, (SELECT COUNT(*) FROM product_reviews r WHERE r.product_id=p.id AND r.status='approved') AS review_count, (SELECT AVG(rating) FROM product_reviews r WHERE r.product_id=p.id AND r.status='approved') AS average_rating FROM products p WHERE p.published=1 ORDER BY p.featured DESC,p.created_at DESC LIMIT 200");
  return json({products:rows.map(r=>product(r,url.origin))});
 }
 if(p.startsWith("/api/media/")&&method==="GET"){
  if(!env.MEDIA_BUCKET)return fail("Media storage is not configured.",503);
  const key=decodeURIComponent(p.slice("/api/media/".length));
  if(!key.startsWith("products/")&&!key.startsWith("campaigns/"))return fail("Not found.",404);  const obj=await env.MEDIA_BUCKET.get(key); if(!obj)return fail("Media not found.",404);
  return new Response(obj.body,{headers:{"content-type":obj.httpMetadata?.contentType||"application/octet-stream","cache-control":"public, max-age=31536000, immutable"}});
 }
 if(p.startsWith("/api/click/")&&method==="GET"){
  const pid=decodeURIComponent(p.slice("/api/click/".length)), item=await first(env.DB,"SELECT * FROM products WHERE id=? AND published=1",pid);
  if(!item||!validUrl(item.affiliate_url))return fail("This offer is no longer available.",404);
  await env.DB.batch([
   env.DB.prepare("UPDATE products SET clicks=clicks+1 WHERE id=?").bind(pid),
   env.DB.prepare("INSERT INTO click_events(id,product_id,product_name,created_at) VALUES(?,?,?,?)").bind(id(),pid,item.name,now())
  ]);
  return Response.redirect(item.affiliate_url,302);
 }
 if(p==="/api/assistant"&&method==="POST"){
  const b=await readBody(request),message=clean(b.message,1200);
  if(message.length<2)return fail("Please enter a question.");
  if(!env.GEMINI_API_KEY)return fail("The Gemini AI assistant is not configured yet. The administrator must add the Gemini API key to Cloudflare Worker secrets.",503);
  const history=Array.isArray(b.history)?b.history.slice(-8).map((m:any)=>({role:m?.role==="assistant"?"model":"user",parts:[{text:clean(m?.content,1200)}]})).filter((m:any)=>m.parts[0].text):[];
  const offers=await all(env.DB,"SELECT name,category,description,price,currency,affiliate_url FROM products WHERE published=1 ORDER BY featured DESC,created_at DESC LIMIT 20");
  const context=offers.map(x=>({name:x.name,category:x.category,description:x.description,price:x.price,currency:x.currency,url:x.affiliate_url}));
  const system="You are the K-M Promotions & Affiliate Hub website assistant. Be warm, professional, clear and detailed. Explain answers in well-structured plain language with short headings or numbered steps when useful. Help visitors understand K-M, published offers, affiliate marketing, product discovery, business promotion, sponsored placements and how to contact the team. Use only the published offer catalogue supplied below for current K-M product facts. Never invent prices, commissions, availability, partner approvals, guarantees, contact details or policies. If information is missing or uncertain, invite the visitor to use the contact action buttons displayed beneath your response. Do not include raw URLs, markdown links, website addresses, WhatsApp links, or email addresses in your answer; the website displays dedicated contact buttons. Never mention kmpromotions.com, www.kmpromotions.com, or any unregistered/custom domain. For affiliate links, disclose that K-M may earn a commission. Do not claim to be a human. Keep responses helpful and focused. Published K-M offers: "+JSON.stringify(context);
  const contents=[...history,{role:"user",parts:[{text:message}]}];
  let response:Response;
  try{
   response=await fetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",{method:"POST",headers:{"content-type":"application/json","x-goog-api-key":env.GEMINI_API_KEY},body:JSON.stringify({systemInstruction:{parts:[{text:system}]},contents,generationConfig:{temperature:0.35,maxOutputTokens:1100}})});
  }catch(e){console.error("Gemini request failed",e);return fail("The AI service could not be reached. Please try again shortly.",502);}
  const result:any=await response.json().catch(()=>null);
  if(!response.ok){console.error("Gemini API returned status",response.status);return fail("Gemini could not complete the request. Please try again shortly.",502);}
  const answer=clean(result?.candidates?.[0]?.content?.parts?.map((part:any)=>part.text||"").join("\n"),7000);
  if(!answer)return fail("The assistant could not generate an answer. Please try again.",503);
  return json({ok:true,answer});
 }
 if(p==="/api/newsletter"&&method==="POST"){
  const b=await readBody(request),email=clean(b.email,254).toLowerCase();
  if(!/^\S+@\S+\.\S+$/.test(email)||b.consent!==true)return fail("Enter a valid email and confirm newsletter consent.");
  const existing=await first(env.DB,"SELECT id,status FROM newsletter_subscribers WHERE email=?",email);
  if(existing?.status==="subscribed")return json({ok:true,message:"You are already subscribed."});
  if(existing){await env.DB.prepare("UPDATE newsletter_subscribers SET status='subscribed',consent_text=?,created_at=?,unsubscribed_at='' WHERE id=?").bind("User opted in via K-M website",now(),existing.id).run();}
  else await env.DB.prepare("INSERT INTO newsletter_subscribers(id,email,status,consent_text,created_at) VALUES(?,?,?,?,?)").bind(id(),email,"subscribed","User opted in via K-M website",now()).run();
  return json({ok:true,message:"Subscription confirmed."});
 }
 if(p==="/api/newsletter/unsubscribe"&&method==="POST"){
  const b=await readBody(request),email=clean(b.email,254).toLowerCase();
  if(!/^\S+@\S+\.\S+$/.test(email))return fail("Enter the email address you subscribed with.");
  const r=await env.DB.prepare("UPDATE newsletter_subscribers SET status='unsubscribed',unsubscribed_at=? WHERE email=?").bind(now(),email).run();
  return r.meta.changes?json({ok:true,message:"You have been unsubscribed."}):fail("No subscription was found for that email.",404);
 }
 if(p==="/api/reviews"&&method==="POST"){
  const b=await readBody(request),productId=clean(b.productId,120),name=clean(b.name,100),rating=Number(b.rating),review=clean(b.review,1200);
  const item=await first(env.DB,"SELECT id FROM products WHERE id=? AND published=1",productId);
  if(!item)return fail("Product not found.",404);
  if(name.length<2||!Number.isInteger(rating)||rating<1||rating>5||review.length<8)return fail("Enter your name, a 1–5 star rating and a review of at least 8 characters.");
  await env.DB.prepare("INSERT INTO product_reviews(id,product_id,reviewer_name,rating,review_text,status,created_at) VALUES(?,?,?,?,?,'pending',?)").bind(id(),productId,name,rating,review,now()).run();
  return json({ok:true,message:"Thank you. Your review will appear after moderation."});
 }
 const reviewList=p.match(/^\/api\/reviews\/([^/]+)$/);
 if(reviewList&&method==="GET"){
  const pid=decodeURIComponent(reviewList[1]),reviews=await all(env.DB,"SELECT id,reviewer_name AS name,rating,review_text AS review,created_at AS createdAt FROM product_reviews WHERE product_id=? AND status='approved' ORDER BY created_at DESC LIMIT 50",pid);
  return json({reviews});
 }
 if(p==="/api/enquiries"&&method==="POST"){
  const b = await readBody(request), name=clean(b.name,120),email=clean(b.email,254).toLowerCase(),type=clean(b.type,80),message=clean(b.message,3000);
  if(name.length<2||!/^\S+@\S+\.\S+$/.test(email)||message.length<10||!type)return fail("Please provide a valid name, email, enquiry type and message.");
  const eid=id(); await env.DB.prepare("INSERT INTO enquiries(id,name,email,business,type,message,status,created_at) VALUES(?,?,?,?,?,?,?,?)").bind(eid,name,email,clean(b.business,160),type,message,"new",now()).run();
  return json({ok:true,id:eid});
 }
 if(p==="/api/admin/products"&&method==="GET"){
  const rows=await all(env.DB,"SELECT * FROM products ORDER BY created_at DESC LIMIT 200");return json({products:rows.map(r=>product(r,url.origin))});
 }
 if(p==="/api/admin/products"&&method==="POST"){
  const b = await readBody(request), name=clean(b.name,160),category=clean(b.category,60),description=clean(b.description,1500),affiliateUrl=clean(b.affiliateUrl,2000);
  if(name.length<2||description.length<10||!category||!validUrl(affiliateUrl))return fail("Enter a product name, category, description and valid destination URL.");
  let media:any[]=[];try{media=Array.isArray(b.media)?await mediaUpload(env,b.media):[];}catch(e){return fail((e as Error).message,400);}
  const planJson=Array.isArray(b.pricingPlans)?JSON.stringify(b.pricingPlans.slice(0,4).map((p:any)=>({name:clean(p.name,60),price:clean(p.price,30),period:["month","year","one-time"].includes(p.period)?p.period:"month"}))):"";
  const pid=id(),t=now();await env.DB.prepare("INSERT INTO products(id,name,category,description,price,currency,affiliate_url,published,clicks,media_json,image_path,created_at,updated_at,featured,sale_price,deal_label,deal_ends_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(pid,name,category,description,planJson||clean(b.price,2000),clean(b.currency,8)||"NGN",affiliateUrl,b.published?1:0,0,JSON.stringify(media),media[0]?.path||"",t,t,b.featured?1:0,clean(b.salePrice,100),clean(b.dealLabel,80),clean(b.dealEndsAt,30)).run();
  return json({ok:true,id:pid});
 }
 const productMatch=p.match(/^\/api\/admin\/products\/([^/]+)$/);
 if(productMatch&&method==="PUT"){
  const pid=decodeURIComponent(productMatch[1]), old=await first(env.DB,"SELECT * FROM products WHERE id=?",pid);if(!old)return fail("Product not found.",404);
  const b = await readBody(request), vals:any={};
  for(const [k,col,max] of [["name","name",160],["category","category",60],["description","description",1500],["price","price",2000],["currency","currency",8],["salePrice","sale_price",100],["dealLabel","deal_label",80],["dealEndsAt","deal_ends_at",30]] as any)if(b[k]!==undefined)vals[col]=clean(b[k],max);
  if(b.featured!==undefined)vals.featured=b.featured?1:0;
  if(Array.isArray(b.pricingPlans)){vals.price=JSON.stringify(b.pricingPlans.slice(0,4).map((p:any)=>({name:clean(p.name,60),price:clean(p.price,30),period:["month","year","one-time"].includes(p.period)?p.period:"month"})));}
  if(b.affiliateUrl!==undefined){if(!validUrl(clean(b.affiliateUrl,2000)))return fail("Enter a valid destination URL.");vals.affiliate_url=clean(b.affiliateUrl,2000);}
  if(b.published!==undefined)vals.published=b.published?1:0;
  if(Array.isArray(b.media)){try{vals.media_json=JSON.stringify(await mediaUpload(env,b.media));vals.image_path=JSON.parse(vals.media_json)[0]?.path||"";}catch(e){return fail((e as Error).message);}}else if(b.mediaFit==="contain"||b.mediaFit==="cover"){const existing=JSON.parse(old.media_json||"[]");vals.media_json=JSON.stringify(existing.map((m:any)=>({...m,fit:b.mediaFit})));}
  const keys=Object.keys(vals);if(!keys.length)return fail("No product changes supplied.");
  vals.updated_at=now();await env.DB.prepare("UPDATE products SET "+keys.map(k=>k+"=?").join(",")+" WHERE id=?").bind(...keys.map(k=>vals[k]),pid).run();return json({ok:true});
 }
 if(productMatch&&method==="DELETE"){const pid=decodeURIComponent(productMatch[1]);await env.DB.prepare("DELETE FROM products WHERE id=?").bind(pid).run();return json({ok:true});}
 if(p==="/api/admin/reviews"&&method==="GET")return json({reviews:await all(env.DB,"SELECT r.id,r.product_id AS productId,p.name AS productName,r.reviewer_name AS name,r.rating,r.review_text AS review,r.status,r.created_at AS createdAt FROM product_reviews r JOIN products p ON p.id=r.product_id ORDER BY r.created_at DESC LIMIT 300")});
 const reviewMatch=p.match(/^\/api\/admin\/reviews\/([^/]+)$/);
 if(reviewMatch&&method==="PUT"){const b=await readBody(request),status=clean(b.status,20);if(!["pending","approved","rejected"].includes(status))return fail("Choose a valid review status.");const r=await env.DB.prepare("UPDATE product_reviews SET status=? WHERE id=?").bind(status,decodeURIComponent(reviewMatch[1])).run();return r.meta.changes?json({ok:true}):fail("Review not found.",404);}
 if(p==="/api/admin/newsletter"&&method==="GET")return json({subscribers:await all(env.DB,"SELECT id,email,status,created_at AS createdAt FROM newsletter_subscribers ORDER BY created_at DESC LIMIT 1000")});
 const subscriberMatch=p.match(/^\/api\/admin\/newsletter\/([^/]+)$/);
 if(subscriberMatch&&method==="PUT"){const b=await readBody(request),status=clean(b.status,20);if(!["subscribed","unsubscribed"].includes(status))return fail("Invalid subscriber status.");const r=await env.DB.prepare("UPDATE newsletter_subscribers SET status=?,unsubscribed_at=? WHERE id=?").bind(status,status==="unsubscribed"?now():"",decodeURIComponent(subscriberMatch[1])).run();return r.meta.changes?json({ok:true}):fail("Subscriber not found.",404);}

 if(p==="/api/admin/enquiries"&&method==="GET")return json({enquiries:await all(env.DB,"SELECT id,name,email,business,type,message,status,created_at AS createdAt,updated_at AS updatedAt FROM enquiries ORDER BY created_at DESC LIMIT 200")});
 const enquiryMatch=p.match(/^\/api\/admin\/enquiries\/([^/]+)$/);
 if(enquiryMatch&&method==="PUT"){const b = await readBody(request),status=clean(b.status,30);if(!["new","in_progress","contacted","closed"].includes(status))return fail("Choose a valid enquiry status.");const r=await env.DB.prepare("UPDATE enquiries SET status=?,updated_at=? WHERE id=?").bind(status,now(),decodeURIComponent(enquiryMatch[1])).run();return r.meta.changes?json({ok:true}):fail("Enquiry not found.",404);}
 if(p==="/api/admin/campaigns"&&method==="GET"){const rows=await all(env.DB,"SELECT id,name,channel,destination_url AS destinationUrl,budget,start_date AS startDate,end_date AS endDate,status,notes,created_at AS createdAt FROM campaigns ORDER BY created_at DESC LIMIT 200");return json({campaigns:rows.map((row:any)=>{let notes=row.notes||"",media:any[]=[];try{if(notes.startsWith("KM_CAMPAIGN_MEDIA:")){const packed=JSON.parse(notes.slice(18));notes=packed.notes||"";media=Array.isArray(packed.media)?packed.media.map((m:any)=>({...m,url:url.origin+"/api/media/"+m.path})):[];}}catch{}return {...row,notes,media};})});}
 if(p==="/api/admin/campaigns"&&method==="POST"){
  const b = await readBody(request),name=clean(b.name,160),channel=clean(b.channel,60),dest=clean(b.destinationUrl,2000),status=clean(b.status,20)||"draft";
  if(name.length<2||!channel||!validUrl(dest)||!["draft","active","paused","completed"].includes(status))return fail("Enter a campaign name, channel and valid destination URL.");
  let media:any[]=[];try{media=Array.isArray(b.media)?await mediaUpload(env,b.media.slice(0,10),"campaigns"):[];}catch(e){return fail((e as Error).message,400);}
  const notes=media.length?"KM_CAMPAIGN_MEDIA:"+JSON.stringify({notes:clean(b.notes,2000),media}):clean(b.notes,2000);
  const cid=id(),t=now();await env.DB.prepare("INSERT INTO campaigns(id,name,channel,destination_url,budget,start_date,end_date,status,notes,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)").bind(cid,name,channel,dest,clean(b.budget,80),clean(b.startDate,10),clean(b.endDate,10),status,notes,t,t).run();return json({ok:true,id:cid});
 }
 const campMatch=p.match(/^\/api\/admin\/campaigns\/([^/]+)$/);
 if(campMatch&&method==="PUT"){const b = await readBody(request),status=clean(b.status,20);if(!["draft","active","paused","completed"].includes(status))return fail("Choose a valid campaign status.");await env.DB.prepare("UPDATE campaigns SET status=?,updated_at=? WHERE id=?").bind(status,now(),decodeURIComponent(campMatch[1])).run();return json({ok:true});}
 if(campMatch&&method==="DELETE"){await env.DB.prepare("DELETE FROM campaigns WHERE id=?").bind(decodeURIComponent(campMatch[1])).run();return json({ok:true});}
 if(p==="/api/admin/analytics"&&method==="GET"){
  const [products,campaigns,enquiries,events]=await Promise.all([all(env.DB,"SELECT * FROM products"),all(env.DB,"SELECT * FROM campaigns"),all(env.DB,"SELECT * FROM enquiries"),all(env.DB,"SELECT * FROM click_events ORDER BY created_at DESC LIMIT 500")]);
  const dayMap=new Map<string,number>();for(let i=29;i>=0;i--){const d=new Date();d.setDate(d.getDate()-i);dayMap.set(d.toISOString().slice(0,10),0);}for(const e of events){const d=String(e.created_at).slice(0,10);if(dayMap.has(d))dayMap.set(d,(dayMap.get(d)||0)+1);}
  const last7=Date.now()-7*86400000,prev7=Date.now()-14*86400000;
  return json({totalClicks:products.reduce((s,x)=>s+Number(x.clicks||0),0),clicks7:events.filter(x=>Date.parse(x.created_at)>=last7).length,previous7:events.filter(x=>Date.parse(x.created_at)>=prev7&&Date.parse(x.created_at)<last7).length,liveOffers:products.filter(x=>x.published).length,campaigns:campaigns.filter(x=>x.status==="active").length,enquiries:enquiries.length,daily:Array.from(dayMap,([date,clicks])=>({date,clicks})),recent:events.slice(0,12).map(x=>({id:x.id,productName:x.product_name,createdAt:x.created_at}))});
 }
 if(p==="/api/admin/conversions"&&method==="GET")return json({conversions:await all(env.DB,"SELECT id,network,transaction_id AS transactionId,product_id AS productId,product_name AS productName,revenue,commission,currency,country,status,converted_at AS convertedAt,created_at AS createdAt FROM conversions ORDER BY created_at DESC LIMIT 200")});
 if(p==="/api/admin/conversions"&&method==="POST"){
  const b = await readBody(request),network=clean(b.network,100),tx=clean(b.transactionId,180),currency=clean(b.currency,8).toUpperCase(),revenue=Number(b.revenue),commission=Number(b.commission),status=clean(b.status,20);
  if(!network||!tx||!["NGN","USD","GBP","EUR","KES","GHS","ZAR"].includes(currency)||!Number.isFinite(revenue)||revenue<0||!Number.isFinite(commission)||commission<0||commission>revenue||!["verified","pending","rejected"].includes(status))return fail("Check network, transaction ID, currency and amounts.");
  const dup=await first(env.DB,"SELECT id FROM conversions WHERE network=? AND transaction_id=?",network,tx);if(dup)return fail("This network transaction ID is already recorded.",409);
  let productName="";if(b.productId){const pr=await first(env.DB,"SELECT name FROM products WHERE id=?",clean(b.productId,120));if(!pr)return fail("Product not found.",404);productName=pr.name;}
  const cid=id();await env.DB.prepare("INSERT INTO conversions(id,network,transaction_id,product_id,product_name,revenue,commission,currency,country,status,converted_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)").bind(cid,network,tx,clean(b.productId,120),productName,revenue,commission,currency,clean(b.country,80),status,clean(b.convertedAt,10)||now().slice(0,10),now()).run();return json({ok:true,id:cid});
 }
 if(p==="/api/admin/payouts"&&method==="GET")return json({payouts:await all(env.DB,"SELECT id,network,amount,currency,reference,status,created_at AS createdAt,paid_at AS paidAt FROM payouts ORDER BY created_at DESC LIMIT 200")});
 if(p==="/api/admin/payouts"&&method==="POST"){
  const b = await readBody(request),network=clean(b.network,100),currency=clean(b.currency,8).toUpperCase(),amount=Number(b.amount),status=clean(b.status,20);
  if(!network||!["NGN","USD","GBP","EUR","KES","GHS","ZAR"].includes(currency)||!Number.isFinite(amount)||amount<=0||!["pending","paid"].includes(status))return fail("Enter a valid payout.");
  const pid=id(),t=now();await env.DB.prepare("INSERT INTO payouts(id,network,amount,currency,reference,status,created_at,paid_at) VALUES(?,?,?,?,?,?,?,?)").bind(pid,network,amount,currency,clean(b.reference,180),status,t,status==="paid"?t:"").run();return json({ok:true,id:pid});
 }
 const payoutMatch=p.match(/^\/api\/admin\/payouts\/([^/]+)$/);
 if(payoutMatch&&method==="PUT"){const b = await readBody(request),status=clean(b.status,20);if(!["pending","paid"].includes(status))return fail("Invalid payout status.");await env.DB.prepare("UPDATE payouts SET status=?,paid_at=? WHERE id=?").bind(status,status==="paid"?now():"",decodeURIComponent(payoutMatch[1])).run();return json({ok:true});}
 if(p==="/robots.txt"&&method==="GET"){
  return new Response("User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /api/\nSitemap: "+url.origin+"/sitemap.xml\n",{headers:{"content-type":"text/plain; charset=utf-8","cache-control":"public, max-age=3600"}});
 }
 if(p==="/sitemap.xml"&&method==="GET"){
  const rows=await all(env.DB,"SELECT id,updated_at FROM products WHERE published=1 ORDER BY updated_at DESC LIMIT 5000");
  const staticEntries=[url.origin+"/",url.origin+"/templates",url.origin+"/jobready",url.origin+"/deals",url.origin+"/advertise"];
  const escapeXml=(v:string)=>v.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&apos;");
  const staticUrls=staticEntries.map((loc:string)=>"<url><loc>"+escapeXml(loc)+"</loc></url>").join("");
  const productUrls=rows.map((r:any)=>"<url><loc>"+escapeXml(url.origin+"/product/"+encodeURIComponent(r.id))+"</loc>"+(r.updated_at?"<lastmod>"+new Date(r.updated_at).toISOString().slice(0,10)+"</lastmod>":"")+"</url>").join("");
  const urls=staticUrls+productUrls;
  return new Response('<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+urls+"</urlset>",{headers:{"content-type":"application/xml; charset=utf-8","cache-control":"public, max-age=3600"}});
 }
 if(p.startsWith("/api/"))return fail("Not found.",404);
 const appRoutes=new Set(["/","/templates","/jobready","/deals","/advertise","/admin","/admin/"]);
 const validProductRoute=/^\/product\/[^/]+\/?$/.test(p);
 if(appRoutes.has(p)||validProductRoute){
  const assetUrl=new URL("/index.html",url);
  const response=await env.ASSETS.fetch(new Request(assetUrl,{headers:request.headers}));
  if(p==="/admin"||p==="/admin/")return response;
  return routeSeoResponse(response,p,url.origin);
 }
 return env.ASSETS.fetch(request);
}
const securityHeaders={
 "Strict-Transport-Security":"max-age=31536000; includeSubDomains; preload",
 "X-Content-Type-Options":"nosniff",
 "Referrer-Policy":"strict-origin-when-cross-origin",
 "X-Frame-Options":"DENY",
 "Content-Security-Policy":"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https:; media-src 'self' blob: https:; connect-src 'self' https:; frame-ancestors 'none'; base-uri 'self'; form-action 'self' https:"
};
function withSecurityHeaders(response:Response):Response{
 const headers=new Headers(response.headers);
 for(const [key,value] of Object.entries(securityHeaders))headers.set(key,value);
 return new Response(response.body,{status:response.status,statusText:response.statusText,headers});
}
export default { async fetch(request:Request,env:Env) { try { return withSecurityHeaders(await handle(request,env)); } catch(e) { console.error("K-M Worker error",e); return withSecurityHeaders(fail("The service is temporarily unavailable.",500)); } } };