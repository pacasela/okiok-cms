// Ротация блока «Шопы»: продвигаемые и обычные магазины.
// Все тестовые строки создаются внутри одной транзакции и откатываются,
// поэтому скрипт можно запускать и на боевой БД — данные не изменяются.
import pool from '../server/db.js';
const client = await pool.connect();
const ok = (name, cond, extra='') => console.log((cond?'PASS':'FAIL')+' '+name+(extra?' :: '+extra:''));
let failed = false;
const check = (n,c,e)=>{ if(!c) failed=true; ok(n,c,e); };
try {
  await client.query('BEGIN');
  const u = (await client.query('SELECT id FROM profiles LIMIT 1')).rows[0].id;
  const ids=[];
  for (let i=1;i<=5;i++){
    const slug='__rotation_test_'+Date.now()+'_'+i;
    const r=await client.query(
      `INSERT INTO companies (id,user_id,name,slug,created_at,is_active,status)
       VALUES (gen_random_uuid(),$1,$2,$3,now() - ($4 || ' days')::interval,true,'active') RETURNING id`,
      [u,'Test '+i,slug,6-i]
    );
    ids.push(r.rows[0].id);
  }
  const featuredSelect = `SELECT p.company_id FROM company_shop_promotions p JOIN companies c ON c.id=p.company_id
    WHERE p.status='active' AND p.expires_at>now() AND c.is_active=true AND c.status='active' AND c.slug LIKE '__rotation_test_%'
    ORDER BY p.last_shown_at ASC NULLS FIRST, p.created_at ASC, p.company_id LIMIT $1 FOR UPDATE OF p SKIP LOCKED`;
  const ordinarySelect = `SELECT c.id FROM companies c
    LEFT JOIN company_shop_rotation r ON r.company_id=c.id
    LEFT JOIN company_shop_promotions p ON p.company_id=c.id AND p.status='active' AND p.expires_at>now()
    WHERE c.is_active=true AND c.status='active' AND c.slug LIKE '__rotation_test_%' AND p.company_id IS NULL AND NOT (c.id = ANY($1::uuid[]))
    ORDER BY r.last_shown_at ASC NULLS FIRST, c.created_at ASC, c.id ASC LIMIT $2 FOR UPDATE OF c SKIP LOCKED`;
  const upsert = `INSERT INTO company_shop_rotation (company_id,last_shown_at,show_count,updated_at)
    SELECT id, clock_timestamp(), 1, now() FROM unnest($1::uuid[]) AS id
    ON CONFLICT (company_id) DO UPDATE SET last_shown_at=EXCLUDED.last_shown_at,
      show_count=company_shop_rotation.show_count+1, updated_at=EXCLUDED.updated_at`;
  const run = async (totalLimit=5) => {
    const promoLimit = Math.min(2,totalLimit);
    const f=(await client.query(featuredSelect,[promoLimit])).rows.map(r=>r.company_id);
    if(f.length) await client.query(`UPDATE company_shop_promotions SET last_shown_at=clock_timestamp(), show_count=show_count+1, updated_at=now() WHERE company_id=ANY($1::uuid[])`,[f]);
    const o=(await client.query(ordinarySelect,[f,totalLimit-f.length])).rows.map(r=>r.id);
    if(o.length) await client.query(upsert,[o]);
    return {f,o,all:[...f,...o]};
  };
  // Обычные без рекламы: смена состава между запросами, без дублей.
  const a=await run(2);
  const b=await run(2);
  check('no promo -> first slots filled by ordinary', a.f.length===0 && a.o.length===2, JSON.stringify(a.all.map(x=>ids.indexOf(x))));
  check('no duplicates in one carousel', new Set(a.all).size===a.all.length);
  check('ordinary rotation changes composition', a.o[0]!==b.o[0] && !b.o.includes(a.o[0]), `${ids.indexOf(a.o[0])} -> ${ids.indexOf(b.o[0])}`);
  // Один промо: 1 рекламная + 1 обычная позиция.
  await client.query(`INSERT INTO company_shop_promotions (company_id,expires_at,status) VALUES ($1,now()+interval '1 day','active')`,[ids[4]]);
  const c=await run(2);
  check('one promo -> 1 promoted + 1 ordinary', c.f.length===1 && c.o.length===1 && c.f[0]===ids[4], JSON.stringify({f:c.f.map(x=>ids.indexOf(x)),o:c.o.map(x=>ids.indexOf(x))}));
  check('promoted not duplicated in ordinary pool', !c.o.includes(ids[4]));
  // Окончание promote: компания возвращается в обычную ротацию.
  await client.query(`UPDATE company_shop_promotions SET expires_at=now()-interval '1 second' WHERE company_id=$1`,[ids[4]]);
  const d=await run(2);
  check('expired promo returns to ordinary rotation', d.f.length===0 && d.o.includes(ids[4]), JSON.stringify(d.o.map(x=>ids.indexOf(x))));
  // Финальная выборка роута: параметр массива uuid должен работать на непустом списке.
  const idsForResponse=[...d.f,...d.o];
  const finalRows=(await client.query(
    `SELECT c.id, array_position($1::uuid[], c.id) AS pos
       FROM companies c WHERE c.id = ANY($1::uuid[]) ORDER BY array_position($1::uuid[], c.id)`,
    [idsForResponse]
  )).rows;
  check('final ordered SELECT works with uuid array', finalRows.length===idsForResponse.length && finalRows.every((r,i)=>r.id===idsForResponse[i]), JSON.stringify(finalRows.map(r=>r.pos)));
} finally {
  await client.query('ROLLBACK');
  client.release();
  await pool.end();
}
process.exit(failed?1:0);
