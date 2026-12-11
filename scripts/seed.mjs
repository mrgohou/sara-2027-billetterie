// Écrit supabase/seed.sql à partir du plan et des tarifs de src/config.js.
// Les tarifs ne servent qu'au premier démarrage : ensuite, ils se règlent dans l'espace admin. Les réservations ne sont pas touchées.
import fs from 'node:fs';
import path from 'node:path';
import { CATEGORIES, EVENT, PREFIX_CATEGORY, TICKETS } from '../src/config.js';
import { sectorOf } from '../src/venue/site.js';

const root = path.resolve(import.meta.dirname, '..');
const raw = JSON.parse(fs.readFileSync(path.join(root, 'src/venue/stands.json'), 'utf8'));
const q = (s) => `'${s.replace(/'/g, "''")}'`;
const stands = raw.map(([id, x, z, , , area]) => {
  const cat = PREFIX_CATEGORY[id.match(/^[A-Z]+/)[0]];
  return `(${q(id)}, ${q(cat)}, ${area}, ${Math.round(area * CATEGORIES[cat].rate)}, ${q(sectorOf(id, x, z))})`;
});
fs.writeFileSync(
  path.join(root, 'supabase/seed.sql'),
  `-- Généré par scripts/seed.mjs : ne pas modifier à la main.
insert into public.settings (days) values (${EVENT.days}) on conflict (only_row) do update set days = excluded.days;
insert into public.ticket_types (id, price) values ${TICKETS.map((t) => `(${q(t.id)}, ${t.price})`).join(', ')}
on conflict (id) do nothing;
insert into public.rates (cat, rate) values ${Object.values(CATEGORIES).map((c) => `(${q(c.id)}, ${c.rate})`).join(', ')}
on conflict (cat) do nothing;
insert into public.stands (id, cat, area, price, sector) values
${stands.join(',\n')}
on conflict (id) do update set cat = excluded.cat, area = excluded.area, sector = excluded.sector;
update public.stands s set price = round(s.area * r.rate) from public.rates r where r.cat = s.cat;
`,
);
console.log(`→ supabase/seed.sql (${stands.length} emplacements)`);
