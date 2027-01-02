const blockLocations = [
  {
    name: 'Saharsa Sadar',
    aliases: ['Saharsa Sadar', 'Saharsa City', 'सहरसा सदर', 'सहरसा शहर', 'Saharsa', 'सहरसा']
  },
  { name: 'Kahara', aliases: ['Kahara', 'कहरा'] },
  { name: 'Simri Bakhtiyarpur', aliases: ['Simri Bakhtiyarpur', 'Simri', 'सिमरी बख्तियारपुर', 'सिमरी'] },
  { name: 'Sonbarsa Raj', aliases: ['Sonbarsa Raj', 'Sonbarsa', 'सोनवर्षा राज', 'सोनबरसा राज', 'सोनवर्षा', 'सोनबरसा'] },
  { name: 'Saur Bazar', aliases: ['Saur Bazar', 'Saur Bazaar', 'Saur Bajar', 'सौर बाजार', 'सौर बाज़ार'] },
  { name: 'Mahishi', aliases: ['Mahishi', 'महिषी'] },
  { name: 'Nauhatta', aliases: ['Nauhatta', 'नौहट्टा', 'नवहट्टा'] },
  { name: 'Paterghat', aliases: ['Paterghat', 'Patarghat', 'पतरघट', 'पतरघाट'] },
  { name: 'Salkhua', aliases: ['Salkhua', 'सलखुआ'] },
  { name: 'Banma Itahari', aliases: ['Banma Itahari', 'Banma Itahri', 'Banma', 'बनमा इटहरी', 'बनमा इतहरी'] }
];

const nearbyDistricts = [
  { name: 'Supaul', aliases: ['Supaul', 'सुपौल'] },
  { name: 'Madhepura', aliases: ['Madhepura', 'मधेपुरा'] },
  { name: 'Khagaria', aliases: ['Khagaria', 'खगड़िया', 'खगडिया'] },
  { name: 'Darbhanga', aliases: ['Darbhanga', 'दरभंगा'] },
  { name: 'Purnia', aliases: ['Purnia', 'Purnea', 'पूर्णिया'] },
  { name: 'Araria', aliases: ['Araria', 'अररिया'] }
];

const broadLocations = [
  { name: 'Bihar', aliases: ['Bihar', 'बिहार'] },
  { name: 'National', aliases: ['India', 'भारत', 'भारतवर्ष'] }
];

const sensitiveStory = /अपराध|हत्या|दुर्घटना|आरोप|बलात्कार|चोरी|पुलिस|राजनीति|घायल|मौत|मृत्यु|crime|death|accident|allegation/i;
const eventCue = /घटना|समारोह|कार्यक्रम|सभा|बैठक|दुर्घटना|हादसा|मुठभेड़|आयोजन|आयोजित|शुरू|हुआ|हुई|हुए|पहुंच|दौरा|छापा|गिरफ्तार|मौत|मृत्यु|घायल|बाढ़|आग|चुनाव|प्रदर्शन|रैली|उद्घाटन|event|incident|accident|meeting|held|happened|occurred|visited|inaugurated|opened|killed|injured|flood|rally|protest|crash|attack/giu;
const locationDescriptors = /^(?:(?:city|district|block|subdivision|town|शहर|नगर|जिला|जिले|प्रखंड|ब्लॉक|थाना क्षेत्र)\s+){0,2}/iu;
const afterLocation = /^(?:में|मे|के पास|के निकट|के आसपास|क्षेत्र में|जिले में|प्रखंड में|ब्लॉक में|थाना क्षेत्र में|स्थित|in\b|at\b|near\b|around\b|within\b)/iu;
const beforeLocation = /(?:\b(?:in|at|near|around|within)\s+|के पास\s+|के निकट\s+|के आसपास\s+)$/iu;

export const SAHARSA_BLOCKS = Object.freeze(blockLocations.map(location => location.name));
export const NEARBY_DISTRICTS = Object.freeze(nearbyDistricts.map(location => location.name));
export const ARTICLE_LOCATIONS = Object.freeze([...SAHARSA_BLOCKS, ...NEARBY_DISTRICTS, 'Bihar', 'National', 'Unknown']);
export const RSS_REGIONS = Object.freeze([...SAHARSA_BLOCKS, ...NEARBY_DISTRICTS, 'Kosi Region', 'Bihar', 'National']);

function normalizedText(value) {
  return String(value || '').normalize('NFKC').toLocaleLowerCase('hi-IN');
}

function isWordCharacter(value) {
  return Boolean(value && /[\p{L}\p{N}]/u.test(value));
}

function hasLocationContext(text, start, end) {
  const before = text.slice(Math.max(0, start - 60), start);
  const after = text.slice(end, end + 80).trimStart();
  const afterPlace = after.replace(locationDescriptors, '');
  return afterLocation.test(afterPlace) || beforeLocation.test(before);
}

function eventDistance(text, start, end) {
  const left = Math.max(0, start - 100);
  const right = Math.min(text.length, end + 100);
  const context = text.slice(left, right);
  let distance = Infinity;
  for (const match of context.matchAll(eventCue)) {
    const cueStart = left + match.index;
    const cueEnd = cueStart + match[0].length;
    distance = Math.min(distance, cueStart > end ? cueStart - end : cueEnd < start ? start - cueEnd : 0);
  }
  return distance;
}

function findLocations(text, locations, priority) {
  const matches = [];
  for (const location of locations) {
    for (const rawAlias of location.aliases) {
      const alias = normalizedText(rawAlias);
      let offset = 0;
      while (offset < text.length) {
        const index = text.indexOf(alias, offset);
        if (index < 0) break;
        const end = index + alias.length;
        const bounded = !isWordCharacter(text[index - 1]) && !isWordCharacter(text[end]);
        if (bounded && hasLocationContext(text, index, end)) {
          matches.push({ location: location.name, index, length: alias.length, priority, eventDistance: eventDistance(text, index, end) });
        }
        offset = end;
      }
    }
  }
  return matches;
}

export function canonicalLocation(value) {
  const normalized = normalizedText(value).trim();
  for (const group of [blockLocations, nearbyDistricts, broadLocations]) {
    for (const location of group) {
      if (location.aliases.some(alias => normalizedText(alias) === normalized)) return location.name;
    }
  }
  return normalized === 'unknown' ? 'Unknown' : null;
}

export function classifyLocation(value, fallbackRegion) {
  const text = normalizedText(value);
  const matches = [
    ...findLocations(text, blockLocations, 0),
    ...findLocations(text, nearbyDistricts, 1),
    ...findLocations(text, broadLocations, 2)
  ];
  matches.sort((left, right) => left.eventDistance - right.eventDistance
    || left.priority - right.priority
    || left.index - right.index
    || right.length - left.length);
  const fallback = blockLocations.find(location => location.name === fallbackRegion)?.name;
  const uncertainMention = /उल्लेख|जिक्र|स्थान नहीं|नहीं बताया|mention(?:ed|s)?|not specified|location unknown/iu;
  const location = matches[0]?.location || (fallback && eventCue.test(text) && !uncertainMention.test(text) ? fallback : 'Unknown');
  const sensitive = sensitiveStory.test(text);
  return {
    relevant: location !== 'Unknown',
    location,
    category: sensitive ? 'अपराध' : 'सहरसा',
    sensitive
  };
}
