import test from 'node:test';
import assert from 'node:assert/strict';
import {
  KOLKATA_HUBS,
  KOLKATA_HUB_LIST,
  PARTNER_LANGUAGE_OPTIONS,
  formatIstDateLabel,
  isWithinKolkataServiceArea,
} from './kolkataHubs';

test('Kolkata hub registry covers all 4 core launch hubs with valid coordinates', () => {
  assert.equal(KOLKATA_HUB_LIST.length, 4);
  for (const hub of KOLKATA_HUB_LIST) {
    assert.equal(isWithinKolkataServiceArea(hub.coords), true, `${hub.name} must be inside Kolkata area`);
    assert.match(hub.pinCode, /^7[01]\d{4}$/);
  }
  assert.equal(KOLKATA_HUBS.salt_lake.shortName, 'Salt Lake');
  assert.equal(KOLKATA_HUBS.new_town.shortName, 'New Town');
  assert.equal(KOLKATA_HUBS.park_street.shortName, 'Park Street');
  assert.equal(KOLKATA_HUBS.howrah.shortName, 'Howrah');
});

test('Bengali replaces Kannada in partner language options', () => {
  const codes = PARTNER_LANGUAGE_OPTIONS.map((opt) => opt.value);
  assert.deepEqual(codes, ['en', 'hi', 'bn']);
  const bn = PARTNER_LANGUAGE_OPTIONS.find((opt) => opt.value === 'bn');
  assert.ok(bn?.label.includes('বাংলা'));
});

test('formatIstDateLabel formats UTC timestamps using Asia/Kolkata timezone', () => {
  // 2026-12-23T19:30:00Z is 2026-12-24 01:00 IST
  const result = formatIstDateLabel(new Date('2026-12-23T19:30:00Z'));
  assert.equal(result, '24 Dec 2026');
});

test('isWithinKolkataServiceArea rejects Bengaluru coordinates', () => {
  assert.equal(isWithinKolkataServiceArea({ lat: 12.9784, lng: 77.6408 }), false);
});
