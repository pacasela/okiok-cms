import pool from '../server/db.js';
const BASE='http://localhost:3099';
async function req(m,p,b,t){const r=await fetch(BASE+p,{method:m,headers:{'Content-Type':'application/json',...(t?{Authorization:'Bearer '+t}:{})},body:b===undefined?undefined:JSON.stringify(b)});const txt=await r.text();let d;try{d=JSON.parse(txt)}catch{d=txt}return{status:r.status,data:d}}
const rnd=Math.random().toString(36).slice(2,8);
const reg=await req('POST','/api/auth/register',{email:`feat-${rnd}@x.ru`,password:'password123',name:'F'});
const tok=reg.data.token, uid=reg.data.user.id;
await pool.query(`UPDATE profiles SET role='admin' WHERE id=$1`,[uid]);
const cat=(await req('GET','/api/categories')).data.categories[0];
const l=await req('POST','/api/listings',{title:`Feat ${rnd}`,description:'Описание объявления для теста фичи',price:5,category_id:cat.id,city:'Москва',images:['/uploads/a.jpg']},tok);
const lid=l.data.listing.id;
const on=await req('POST',`/api/admin/listings/${lid}/feature`,{},tok);
console.log('feature ON:', on.status, JSON.stringify(on.data.listing));
const st=await req('POST',`/api/admin/listings/${lid}/status`,{status:'active'},tok);
console.log('status POST:', st.status, st.data.listing?.status);
const off=await req('POST',`/api/admin/listings/${lid}/feature`,{},tok);
console.log('feature OFF:', off.status, JSON.stringify(off.data.listing));
// invalid uuid shouldn't 500
const bad=await req('POST',`/api/admin/listings/not-a-uuid/status`,{status:'active'},tok);
console.log('invalid uuid status:', bad.status);
await pool.query('DELETE FROM listings WHERE id=$1',[lid]);
await pool.query('DELETE FROM profiles WHERE id=$1',[uid]);
await pool.end();
