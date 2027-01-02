import assert from 'node:assert/strict';
import { ARTICLE_LOCATIONS, NEARBY_DISTRICTS, RSS_REGIONS, SAHARSA_BLOCKS, canonicalLocation, classifyLocation } from '../location.js';

const blockStories = [
  ['सहरसा सदर में विद्यालय कार्यक्रम शुरू हुआ', 'Saharsa Sadar'],
  ['कहरा में स्वास्थ्य शिविर आयोजित हुआ', 'Kahara'],
  ['सिमरी बख्तियारपुर में विद्यालय कार्यक्रम शुरू हुआ', 'Simri Bakhtiyarpur'],
  ['सोनवर्षा राज में बैठक हुई', 'Sonbarsa Raj'],
  ['सौर बाजार में सड़क निर्माण शुरू हुआ', 'Saur Bazar'],
  ['महिषी में स्वास्थ्य शिविर लगा', 'Mahishi'],
  ['नौहट्टा में विद्यालय कार्यक्रम आयोजित हुआ', 'Nauhatta'],
  ['पतरघट में बैठक आयोजित हुई', 'Paterghat'],
  ['सलखुआ में बाढ़ राहत शिविर लगा', 'Salkhua'],
  ['बनमा इटहरी में स्वास्थ्य शिविर शुरू हुआ', 'Banma Itahari']
];

for (const [story, location] of blockStories) {
  const result = classifyLocation(story);
  assert.equal(result.location, location, story);
  assert.equal(result.relevant, true, story);
}

for (const [story, location] of [
  ['सुपौल जिले में बाढ़ राहत शिविर लगाया गया', 'Supaul'],
  ['मधेपुरा में बैठक आयोजित हुई', 'Madhepura'],
  ['खगड़िया जिले में विद्यालय का उद्घाटन हुआ', 'Khagaria'],
  ['दरभंगा में स्वास्थ्य शिविर शुरू हुआ', 'Darbhanga'],
  ['पूर्णिया में सड़क दुर्घटना हुई', 'Purnia'],
  ['अररिया में मतदान शुरू हुआ', 'Araria'],
  ['बिहार में बाढ़ राहत कार्य शुरू हुआ', 'Bihar'],
  ['भारत में जनगणना की प्रक्रिया शुरू हुई', 'National']
]) {
  assert.equal(classifyLocation(story).location, location, story);
}

assert.deepEqual(classifyLocation('सहरसा सांसद ने सुपौल में सभा की').location, 'Supaul');
assert.equal(classifyLocation('सहरसा में रहने वाले नेता ने सुपौल में सभा की').location, 'Supaul');
assert.equal(classifyLocation('खबर में सहरसा और सुपौल का उल्लेख है').location, 'Unknown');
assert.equal(classifyLocation('कार्यक्रम में नई सड़क योजना की घोषणा हुई', 'Saharsa Sadar').location, 'Saharsa Sadar');
assert.equal(classifyLocation('कहरा क्षेत्र में यह पहल शुरू हुई', 'Saharsa Sadar').location, 'Kahara');
assert.equal(classifyLocation('सांसद ने आज दोनों मुद्दों पर चर्चा की', 'Saharsa Sadar').location, 'Unknown');
assert.equal(classifyLocation('चेन्नई में क्रिकेट प्रतियोगिता').relevant, false);
assert.equal(classifyLocation('सहरसा शहर में सड़क दुर्घटना हुई').sensitive, true);
assert.equal(classifyLocation('सहरसा शहर में सड़क दुर्घटना हुई').category, 'अपराध');
assert.equal(canonicalLocation('Patarghat'), 'Paterghat');
assert.equal(canonicalLocation('Saharsa City'), 'Saharsa Sadar');
assert.equal(canonicalLocation('Unknown'), 'Unknown');
assert.equal(SAHARSA_BLOCKS.length, 10);
assert.equal(NEARBY_DISTRICTS.length, 6);
assert.ok(RSS_REGIONS.includes('National'));
assert.ok(ARTICLE_LOCATIONS.includes('Unknown'));

console.log('Location tests passed: ten Saharsa blocks, nearby districts, broad regions, mention-only rejection, and sensitive classification.');
