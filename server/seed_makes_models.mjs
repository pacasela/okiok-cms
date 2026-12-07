import pool from './db.js';

const carBrands = [
  { name: 'Audi', models: ['A3','A4','A6','Q5','Q7'] },
  { name: 'BMW', models: ['3 ?????','5 ?????','7 ?????','X3','X5','X6'] },
  { name: 'Chevrolet', models: ['Aveo','Cruze','Lacetti','Niva','Captiva'] },
  { name: 'Ford', models: ['Focus','Mondeo','Fiesta','Kuga','Explorer'] },
  { name: 'Honda', models: ['Accord','Civic','CR-V','Fit'] },
  { name: 'Hyundai', models: ['Solaris','Elantra','Sonata','Tucson','Creta','Santa Fe'] },
  { name: 'Kia', models: ['Rio','Ceed','Optima','Sportage','Sorento','Cerato'] },
  { name: 'Lada (???)', models: ['Granta','Vesta','Largus','Niva','Priora','Kalina'] },
  { name: 'Lexus', models: ['RX','NX','ES','GX','LX'] },
  { name: 'Mazda', models: ['3','6','CX-5','CX-7'] },
  { name: 'Mercedes-Benz', models: ['C-?????','E-?????','S-?????','GLC','GLE'] },
  { name: 'Mitsubishi', models: ['Lancer','Outlander','Pajero','ASX'] },
  { name: 'Nissan', models: ['Almera','Tiida','X-Trail','Qashqai','Juke'] },
  { name: 'Renault', models: ['Logan','Duster','Sandero','Kaptur','Arkana'] },
  { name: 'Skoda', models: ['Octavia','Rapid','Superb','Kodiaq'] },
  { name: 'Toyota', models: ['Camry','Corolla','RAV4','Land Cruiser','Prado','Highlander'] },
  { name: 'Volkswagen', models: ['Polo','Passat','Tiguan','Touareg','Golf'] },
  { name: '???', models: ['Patriot','Hunter','?????','???????'] },
  { name: '???', models: ['??????','??????','?????'] },
  { name: 'Chery', models: ['Tiggo 4','Tiggo 7','Tiggo 8'] },
  { name: 'Geely', models: ['Atlas','Coolray','Monjaro','Tugella'] },
  { name: 'Haval', models: ['Jolion','F7','Dargo','H9'] },
];

const toolBrands = [
  { name: 'Bosch', models: ['????? ? ???????????','???????????','???????? (???)','??????? ? ????','????????????? ???????????'] },
  { name: 'Makita', models: ['????? ? ???????????','???????????','???????? (???)','????','??????? ???????'] },
  { name: 'DeWalt', models: ['????? ? ???????????','???????????','???????? (???)','????','?????? ????????????'] },
  { name: 'Metabo', models: ['????? ? ???????????','???????????','???????? (???)','????'] },
  { name: 'Hitachi HiKOKI', models: ['????? ? ???????????','???????????','???????? (???)','????'] },
  { name: '?????????', models: ['????? ? ???????????','???????????','???????? (???)','????'] },
  { name: '????', models: ['????? ? ???????????','???????????','???????? (???)','?????? ????????????'] },
  { name: 'Stihl', models: ['?????????','????????','?????????????','????? ???????? ????????'] },
  { name: 'Husqvarna', models: ['?????????','????????','?????????????'] },
];

const map = {
  '?':'a','?':'b','?':'v','?':'g','?':'d','?':'e','?':'e','?':'zh','?':'z','?':'i','?':'y',
  '?':'k','?':'l','?':'m','?':'n','?':'o','?':'p','?':'r','?':'s','?':'t','?':'u','?':'f',
  '?':'h','?':'ts','?':'ch','?':'sh','?':'sch','?':'','?':'y','?':'','?':'e','?':'yu','?':'ya'
};
function slugPart(s){
  let out = '';
  const str = String(s).toLowerCase();
  for (const ch of str) {
    if (map[ch] !== undefined) out += map[ch];
    else if ((ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9')) out += ch;
    else out += '-';
  }
  return out.replace(/-+/g,'-').replace(/^-|-$/g,'') || 'x';
}

async function main(){
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const carsParent = await client.query("select id from categories where slug='auto-cars'");
    if (carsParent.rowCount) {
      const parentId = carsParent.rows[0].id;
      let bSort = 1;
      for (const b of carBrands) {
        const bSlug = 'auto-cars-' + slugPart(b.name);
        let brand = await client.query('select id from categories where slug=$1',[bSlug]);
        if (!brand.rowCount) {
          brand = await client.query(
            `insert into categories (name, slug, icon, parent_id, sort_order, is_active)
             values ($1,$2,'Car',$3,$4,true) returning id`,
            [b.name, bSlug, parentId, bSort]
          );
        }
        const brandId = brand.rows[0].id;
        let mSort = 1;
        for (const m of b.models) {
          const mSlug = bSlug + '-' + slugPart(m);
          const ex = await client.query('select 1 from categories where slug=$1',[mSlug]);
          if (!ex.rowCount) {
            await client.query(
              `insert into categories (name, slug, icon, parent_id, sort_order, is_active)
               values ($1,$2,'Car',$3,$4,true)`,
              [m, mSlug, brandId, mSort]
            );
          }
          mSort++;
        }
        bSort++;
      }
      console.log('cars seeded');
    } else console.log('auto-cars not found');

    const toolsParent = await client.query("select id from categories where slug='home-garden-tools'");
    if (toolsParent.rowCount) {
      const parentId = toolsParent.rows[0].id;
      let bSort = 1;
      for (const b of toolBrands) {
        const bSlug = 'tools-' + slugPart(b.name);
        let brand = await client.query('select id from categories where slug=$1',[bSlug]);
        if (!brand.rowCount) {
          brand = await client.query(
            `insert into categories (name, slug, icon, parent_id, sort_order, is_active)
             values ($1,$2,'Wrench',$3,$4,true) returning id`,
            [b.name, bSlug, parentId, bSort]
          );
        }
        const brandId = brand.rows[0].id;
        let mSort = 1;
        for (const m of b.models) {
          const mSlug = bSlug + '-' + slugPart(m);
          const ex = await client.query('select 1 from categories where slug=$1',[mSlug]);
          if (!ex.rowCount) {
            await client.query(
              `insert into categories (name, slug, icon, parent_id, sort_order, is_active)
               values ($1,$2,'Wrench',$3,$4,true)`,
              [m, mSlug, brandId, mSort]
            );
          }
          mSort++;
        }
        bSort++;
      }
      console.log('tools seeded');
    } else console.log('home-garden-tools not found');

    await client.query('COMMIT');
    const cnt = await client.query("select count(*) from categories");
    console.log('total categories', cnt.rows[0].count);
  } catch(e){
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

main().then(()=>process.exit(0)).catch(e=>{ console.error(e); process.exit(1); });
