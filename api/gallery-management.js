import {readAccessToken} from './_auth.js';
const url=()=>process.env.SUPABASE_URL||process.env.NEXT_PUBLIC_SUPABASE_URL;
function h(key,profile=false){return {apikey:key,...(profile?{'Accept-Profile':'beautiful_you'}:{}),...(profile?{'Content-Profile':'beautiful_you'}:{})};}
export default async function handler(req,res){
  const token=readAccessToken(req),supabaseUrl=url(),anon=process.env.SUPABASE_ANON_KEY||process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,service=process.env.SUPABASE_SERVICE_ROLE_KEY;
  if(!token||!supabaseUrl||!anon||!service)return res.status(401).json({error:'Sign in with an authorised Beautiful You account.'});
  const auth=await fetch(`${supabaseUrl}/auth/v1/user`,{headers:{apikey:anon,Authorization:`Bearer ${token}`}});if(!auth.ok)return res.status(401).json({error:'Sign-in expired.'});const user=await auth.json();
  if(user.app_metadata?.beautiful_you_force_password_change===true)return res.status(403).json({password_change_required:true,error:'Choose a new password before continuing.'});
  const membership=await fetch(`${supabaseUrl}/rest/v1/members?user_id=eq.${encodeURIComponent(user.id)}&status=eq.active&select=role`,{headers:h(service,true)});if(!membership.ok)return res.status(503).json({error:'Unable to verify Beautiful You membership.'});
  const role=(await membership.json())[0]?.role;if(!['owner','admin','manager'].includes(role))return res.status(403).json({error:'Gallery management is available to owners, admins and managers.'});
  res.setHeader('Cache-Control','private, no-store');
  const action=String(req.query?.action||'');
  if(req.method==='GET'){
    if(action==='items'){const page=Math.max(0,Math.min(500,Number.parseInt(req.query?.page||'0',10)||0)),limit=50,offset=page*limit;const status=String(req.query?.status||'');const search=String(req.query?.search||'').replace(/[,*()%]/g,' ').trim().slice(0,80);let query=`select=*&order=sort_order.asc,created_at.desc&limit=${limit}&offset=${offset}`;if(['draft','published','archived'].includes(status))query+=`&status=eq.${status}`;if(search)query+=`&or=(title.ilike.*${encodeURIComponent(search)}*,caption.ilike.*${encodeURIComponent(search)}*,category.ilike.*${encodeURIComponent(search)}*)`;const result=await fetch(`${supabaseUrl}/rest/v1/gallery_items?${query}`,{headers:h(service,true)});if(!result.ok)return res.status(502).json({error:'Unable to search gallery records.'});const resultRows=await result.json();const items=await Promise.all(resultRows.map(async item=>{if(!item.storage_path&&!item.thumbnail_path)return {...item,preview_url:item.image_url};const path=item.thumbnail_path||item.storage_path,response=await fetch(`${supabaseUrl}/storage/v1/object/sign/beautiful-you-gallery-private/${path.split('/').map(encodeURIComponent).join('/')}`,{method:'POST',headers:{apikey:service,'Content-Type':'application/json'},body:JSON.stringify({expiresIn:600})});if(!response.ok)return {...item,preview_url:null};const signed=await response.json();return {...item,preview_url:signed.signedURL?.startsWith('http')?signed.signedURL:`${supabaseUrl}/storage/v1${signed.signedURL}`};}));return res.status(200).json({items,has_more:items.length===limit,page});}
    if(action==='categories'||!action){
      const requests=await Promise.all([
        fetch(`${supabaseUrl}/rest/v1/gallery_categories?select=*&order=sort_order.asc,name.asc`,{headers:h(service,true)}),
        fetch(`${supabaseUrl}/rest/v1/gallery_albums?select=*&order=created_at.desc&limit=200`,{headers:h(service,true)}),
        fetch(`${supabaseUrl}/rest/v1/gallery_items?select=*&order=sort_order.asc,created_at.desc&limit=60`,{headers:h(service,true)})
      ]);
      const [categories,albums,items]=requests;
      if(!items.ok)return res.status(502).json({error:'Unable to load photographs from the gallery database. Please retry.'});
      const [categoryRows,albumRows,itemRows]=await Promise.all([
        categories.ok?categories.json():Promise.resolve([]),
        albums.ok?albums.json():Promise.resolve([]),
        items.json()
      ]);
      const previewRows=await Promise.all(itemRows.map(async item=>{
        if(!item.thumbnail_path&&!item.storage_path)return {...item,preview_url:item.image_url||null,preview_error:null};
        const path=item.thumbnail_path||item.storage_path;
        try{
          const response=await fetch(`${supabaseUrl}/storage/v1/object/sign/beautiful-you-gallery-private/${path.split('/').map(encodeURIComponent).join('/')}`,{method:'POST',headers:{apikey:service,'Content-Type':'application/json'},body:JSON.stringify({expiresIn:600})});
          if(!response.ok)return {...item,preview_url:null,preview_error:`Private image preview could not be generated (storage response ${response.status}).`};
          const signed=await response.json(),signedPath=signed.signedURL||signed.signedUrl;
          const preview=signedPath?(signedPath.startsWith('http')?signedPath:`${supabaseUrl}/storage/v1${signedPath}`):null;
          return {...item,preview_url:preview,preview_error:preview?null:'Storage did not return a signed preview URL.'};
        }catch{return {...item,preview_url:null,preview_error:'Private image preview request failed. Retry the gallery load.'};}
      }));
      return res.status(200).json({categories:categoryRows,albums:albumRows,items:previewRows,has_more:itemRows.length===60,page:0,warnings:{categories:!categories.ok,albums:!albums.ok}});
    }
  }
  const tables={category:'gallery_categories',album:'gallery_albums'};const table=tables[action];if(!table)return res.status(400).json({error:'Choose a gallery category or album action.'});
  const fields=action==='category'?['name','slug','description','sort_order','active']:['title','slug','introduction','story','story_consent_confirmed','anonymous_story','category_id','cover_item_id','event_date','location','featured','status','sort_order'];
  const body=req.body||{},data=Object.fromEntries(fields.filter(key=>Object.hasOwn(body,key)).map(key=>[key,body[key]]));
  if(action==='album'&&data.status==='published'&&data.story&&!data.story_consent_confirmed)return res.status(400).json({error:'Document informed consent for a public personal story or remove the story text.'});
  const endpoint=`${supabaseUrl}/rest/v1/${table}`,writeHeaders={...h(service,true),'Content-Type':'application/json',Prefer:'return=representation'};
  if(req.method==='POST'){
    if(action==='album')data.created_by=user.id;
    if(!Object.keys(data).length)return res.status(400).json({error:'Enter the gallery details first.'});
    const result=await fetch(endpoint,{method:'POST',headers:writeHeaders,body:JSON.stringify(data)});return res.status(result.status).json(await result.json());
  }
  if(req.method==='PATCH'){
    if(!body.id)return res.status(400).json({error:'A record ID is required.'});
  if(action==='album'&&data.status==='published'){const prior=await fetch(`${endpoint}?id=eq.${encodeURIComponent(body.id)}&select=story,story_consent_confirmed`,{headers:h(service,true)});if(!prior.ok)return res.status(502).json({error:'Unable to verify story consent before publishing.'});const current=(await prior.json())[0]||{};if((data.story??current.story)&&!(data.story_consent_confirmed??current.story_consent_confirmed))return res.status(400).json({error:'Document informed consent for the story before publishing this album.'});}
    const result=await fetch(`${endpoint}?id=eq.${encodeURIComponent(body.id)}`,{method:'PATCH',headers:writeHeaders,body:JSON.stringify(data)});return res.status(result.status).json(await result.json());
  }
  return res.status(405).json({error:'Method not allowed.'});
}
