// SARA 2027 : événement, charte et offres. Dates et tarifs : valeurs de départ, ensuite réglées dans l'espace admin.

export const EVENT = {
  code: 'SARA',
  name: 'SARA 2027',
  fullName: 'Salon International de l’Agriculture et des Ressources Animales',
  place: 'Parc des Expositions d’Abidjan',
  /** Premier jour au format 'AAAA-MM-JJ'. Tant que c'est null, le site affiche « Jour 1 », « Jour 2 »… */
  startDate: null,
  days: 10,
  /** true : le site signale que les tarifs sont provisoires. */
  provisional: true,
};

// couleurs relevées sur le logo officiel
export const BRAND = {
  red: '#f40002',
  orange: '#ff5a00',
  amber: '#febf00',
  yellow: '#f2e000',
  green: '#68bc02',
  stem: '#58a942',
  magenta: '#bc0182',
  purple: '#5b1a80',
  blue: '#017bc8',
  ink: '#23301f',
  pick: '#ff4a00', // sélection en cours
};

/** Entrées visiteurs, par personne et par jour. */
export const TICKETS = [
  { id: 'adulte', label: 'Adulte', desc: '15 ans et plus', price: 1000 },
  { id: 'enfant', label: 'Enfant', desc: '12 à 14 ans', price: 500 },
];

/** Emplacements réservables. `rate` = FCFA par m² pour toute la durée du salon. */
export const CATEGORIES = {
  exposant: { id: 'exposant', label: 'Stand exposant', plural: 'Stands exposants', desc: 'Halls, chapiteaux et marché', rate: 50000, color: BRAND.green },
  resto: { id: 'resto', label: 'Stand restauration', plural: 'Restauration', desc: 'Village du SARA, cuisine incluse', rate: 40000, color: BRAND.amber },
  betail: { id: 'betail', label: 'Emplacement bétail', plural: 'Emplacements bétail', desc: 'Enclos près du ring', rate: 15000, color: BRAND.magenta },
  engins: { id: 'engins', label: 'Parcelle engins', plural: 'Parcelles engins', desc: 'Machines en plein air', rate: 10000, color: BRAND.blue },
};

/** Préfixe du numéro sur le plan → catégorie vendue. */
export const PREFIX_CATEGORY = { H: 'exposant', SE: 'exposant', A: 'exposant', B: 'exposant', C: 'exposant', D: 'exposant', E: 'exposant', F: 'exposant', G: 'exposant', VG: 'resto', VD: 'resto', ME: 'betail', EN: 'engins' };

export const SPECIES = ['Bovins', 'Ovins', 'Caprins', 'Porcins', 'Volailles', 'Autre espèce'];

export const LIMITS = { stands: 6, entries: 20 };

/** Applique les dates et les tarifs réglés dans l'espace admin. */
export function applyCatalog({ rates, tickets, startDate, provisional }) {
  for (const id in rates) CATEGORIES[id].rate = rates[id];
  for (const t of TICKETS) t.price = tickets[t.id] ?? t.price;
  Object.assign(EVENT, { startDate, provisional });
}

/** Libellé d'un jour : date réelle si elle est connue, sinon « Jour n ». */
export function dayLabel(n, long = false) {
  if (!EVENT.startDate) return `Jour ${n}`;
  const d = new Date(`${EVENT.startDate}T12:00:00`);
  d.setDate(d.getDate() + n - 1);
  return d.toLocaleDateString('fr-FR', long ? { weekday: 'long', day: 'numeric', month: 'long' } : { weekday: 'short', day: 'numeric' });
}

export function eventDates() {
  if (!EVENT.startDate) return 'Dates à confirmer';
  return `Du ${dayLabel(1, true)} au ${dayLabel(EVENT.days, true)}`;
}

export const formatPrice = (v) => `${Math.round(v).toLocaleString('fr-FR')} FCFA`;
export const formatArea = (v) => `${v.toLocaleString('fr-FR')} m²`;
