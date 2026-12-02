// NAP normalization + diff classification.
// The whole point of Citewatch: "(217) 555-0134" vs "217-555-0134" is NOT a
// citation problem, but "123 Main St" vs "456 Oak Ave" is. We normalize
// phone formats, whitespace, case, punctuation and common street/unit
// abbreviations before comparing, then classify each field as:
//   match       — byte-identical (after trim)
//   formatting  — same data, different formatting (safe to ignore)
//   mismatch    — genuinely different data (hurts local rankings — fix it)
//   missing     — directory listing has no value entered yet

const ABBREVIATIONS = {
  // street types (USPS-style)
  street: 'st', avenue: 'ave', boulevard: 'blvd', drive: 'dr', road: 'rd',
  lane: 'ln', court: 'ct', place: 'pl', square: 'sq', terrace: 'ter',
  highway: 'hwy', parkway: 'pkwy', circle: 'cir', trail: 'trl',
  // unit designators
  suite: 'ste', apartment: 'apt', building: 'bldg', floor: 'fl',
  department: 'dept', room: 'rm', number: 'no',
  // directionals
  north: 'n', south: 's', east: 'e', west: 'w',
  northeast: 'ne', northwest: 'nw', southeast: 'se', southwest: 'sw'
};

function normalizePhone(raw) {
  let digits = String(raw || '').replace(/\D/g, '');
  // drop US country code so "+1 (217) 555-0134" == "217-555-0134"
  if (digits.length === 11 && digits.startsWith('1')) digits = digits.slice(1);
  return digits;
}

function normalizeName(raw) {
  return String(raw || '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const PROVINCES = {
  alberta: 'ab', 'british columbia': 'bc', manitoba: 'mb', 'new brunswick': 'nb',
  'newfoundland and labrador': 'nl', 'nova scotia': 'ns', ontario: 'on',
  'prince edward island': 'pe', quebec: 'qc', saskatchewan: 'sk',
  'northwest territories': 'nt', nunavut: 'nu', yukon: 'yt',
  'nouveau brunswick': 'nb', 'terre neuve et labrador': 'nl',
  'nouvelle ecosse': 'ns', 'ile du prince edouard': 'pe',
  'territoires du nord ouest': 'nt', 'colombie britannique': 'bc'
};
const POSTAL = /\b([abceghjklmnprstvxy]\d[abceghjklmnprstvwxyz])[ -]?(\d[abceghjklmnprstvwxyz]\d)$/;
const PROVINCE_NAMES = Object.keys(PROVINCES).sort((a, b) => b.length - a.length).join('|').replaceAll(' ', '[- ]');
const PROVINCE_SUFFIX = new RegExp(' (?:' + PROVINCE_NAMES + '|' + Object.values(PROVINCES).join('|') + ')$');
const CANADIAN_STREETS = {
  av: 'ave', boul: 'blvd', ch: 'chem', chemin: 'chem',
  crescent: 'cres', croissant: 'crois', promenade: 'prom',
  autoroute: 'aut', allee: 'all', ouest: 'w', o: 'w', nord: 'n', sud: 's', est: 'e',
  'nord-est': 'ne', 'nord-ouest': 'nw', 'sud-est': 'se', 'sud-ouest': 'sw',
  no: 'nw', so: 'sw'
};

function normalizeAddress(raw) {
  let cleaned = String(raw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[.,]/g, ' ')
    .replace(/[^a-z0-9#\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const domestic = cleaned.replace(/\s+canada$/, '');
  const postal = domestic.match(POSTAL);
  const location = (postal ? domestic.slice(0, postal.index) : domestic).trim();
  const canadian = Boolean(postal || cleaned !== domestic || PROVINCE_SUFFIX.test(location));

  let unit = '';
  if (canadian) {
    cleaned = location.replace(PROVINCE_SUFFIX, (value) => {
      const key = value.trim().replaceAll('-', ' ');
      return ' ' + (PROVINCES[key] || key);
    });
    // Canada Post's unit-civic form and explicit suite forms use the same unit.
    cleaned = cleaned.replace(/^([a-z0-9]+)-(\d+[a-z]?)(?= )/, (_, number, civic) => {
      unit = number;
      return civic;
    });
    cleaned = cleaned.replace(/(?:^| )(?:suite|ste|apartment|apt|appartement|app|unite|unit|bureau|#) *#? *([a-z0-9]+(?:-[a-z0-9]+)?)(?= |$)/, (match, number) => {
      if (unit && unit !== number) return match;
      unit = number;
      return '';
    });
    if (postal) cleaned += ' ' + postal[1] + postal[2];
  }

  const address = cleaned.replace(/#/g, ' ').trim().split(/\s+/)
    .map((token) => (canadian && CANADIAN_STREETS[token]) || ABBREVIATIONS[token] || token)
    .join(' ');
  return unit ? address + ' unit ' + unit : address;
}

const NORMALIZERS = {
  name: normalizeName,
  address: normalizeAddress,
  phone: normalizePhone
};

// → 'match' | 'formatting' | 'mismatch' | 'missing'
function compareField(canonical, current, type) {
  const can = String(canonical || '').trim();
  const cur = String(current || '').trim();
  if (!cur) return 'missing';
  if (can === cur) return 'match';
  const norm = NORMALIZERS[type] || normalizeName;
  return norm(can) === norm(cur) ? 'formatting' : 'mismatch';
}

// Compares a business's canonical NAP against one directory listing.
// Returns per-field classification + an overall status:
//   any mismatch → 'mismatch'; else any missing → 'incomplete';
//   else any formatting → 'formatting'; else 'match'.
function diffListing(business, listing) {
  const fields = {
    name: {
      canonical: business.name || '',
      current: listing.current_name || '',
      status: compareField(business.name, listing.current_name, 'name')
    },
    address: {
      canonical: business.address || '',
      current: listing.current_address || '',
      status: compareField(business.address, listing.current_address, 'address')
    },
    phone: {
      canonical: business.phone || '',
      current: listing.current_phone || '',
      status: compareField(business.phone, listing.current_phone, 'phone')
    }
  };
  const statuses = Object.values(fields).map((f) => f.status);
  let overall = 'match';
  if (statuses.includes('mismatch')) overall = 'mismatch';
  else if (statuses.includes('missing')) overall = 'incomplete';
  else if (statuses.includes('formatting')) overall = 'formatting';
  return { fields, overall };
}

module.exports = { normalizePhone, normalizeName, normalizeAddress, compareField, diffListing };
