export interface KolkataHub {
  id: string;
  code: string;
  name: string;
  shortName: string;
  address: string;
  pinCode: string;
  phone: string;
  coords: { lat: number; lng: number };
  serviceZones: string[];
}

export const KOLKATA_HUBS: Record<'salt_lake' | 'new_town' | 'park_street' | 'howrah', KolkataHub> = {
  salt_lake: {
    id: 'hub-kol-sl5',
    code: 'KOL-SL5',
    name: 'SmartRun Electrical & Hardware Hub — Salt Lake',
    shortName: 'Salt Lake',
    address: 'Plot E2-4, Sector V, Bidhannagar, Salt Lake, Kolkata 700091',
    pinCode: '700091',
    phone: '+91 33 4021 9101',
    coords: { lat: 22.5726, lng: 88.431 },
    serviceZones: ['Sector V', 'Salt Lake AE-BJ', 'Karunamoyee', 'Mahishbathan'],
  },
  new_town: {
    id: 'hub-kol-nt1',
    code: 'KOL-NT1',
    name: 'SmartRun Express Hub — New Town',
    shortName: 'New Town',
    address: 'Street 124, Action Area I, New Town, Kolkata 700156',
    pinCode: '700156',
    phone: '+91 33 4021 9144',
    coords: { lat: 22.5816, lng: 88.4586 },
    serviceZones: ['Action Area I', 'Action Area II', 'Biswa Bangla Gate', 'Eco Park'],
  },
  park_street: {
    id: 'hub-kol-pst',
    code: 'KOL-PST',
    name: 'SmartRun Supply Hub — Park Street',
    shortName: 'Park Street',
    address: '42 Park Street, Near Camac Street Crossing, Kolkata 700016',
    pinCode: '700016',
    phone: '+91 33 4021 9188',
    coords: { lat: 22.5535, lng: 88.3525 },
    serviceZones: ['Park Street', 'Camac Street', 'Ballygunge', 'Alipore'],
  },
  howrah: {
    id: 'hub-kol-hwh',
    code: 'KOL-HWH',
    name: 'SmartRun Electrical Hub — Howrah',
    shortName: 'Howrah',
    address: '18 Foreshore Road, Near Howrah Station, Howrah 711101',
    pinCode: '711101',
    phone: '+91 33 4021 9215',
    coords: { lat: 22.5839, lng: 88.3426 },
    serviceZones: ['Howrah Station', 'Shibpur', 'Salkia', 'Liluah'],
  },
};

export const KOLKATA_HUB_LIST: KolkataHub[] = Object.values(KOLKATA_HUBS);

export const ELECTRICAL_CONSTRUCTION_SKU_CATEGORIES = [
  'Switchgear & MCBs',
  'Copper Wires & Cables',
  'LED Lighting & Battens',
  'PVC Conduits & Accessories',
  'Sockets, Switches & Plates',
  'Waterproofing & Sealants',
  'Fasteners & Anchors',
  'Site Electrical Tools & Testers',
] as const;

export type PartnerLanguageCode = 'en' | 'hi' | 'bn';

export const PARTNER_LANGUAGE_OPTIONS: ReadonlyArray<{
  value: PartnerLanguageCode;
  label: string;
}> = [
  { value: 'en', label: 'English' },
  { value: 'hi', label: 'Hindi (हिन्दी)' },
  { value: 'bn', label: 'Bengali (বাংলা)' },
];

/**
 * Formats a timestamp in India Standard Time (Asia/Kolkata), e.g. "23 Dec 2026".
 */
export function formatIstDateLabel(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).formatToParts(date);

  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  const month = parts.find((p) => p.type === 'month')?.value ?? 'Jan';
  const year = parts.find((p) => p.type === 'year')?.value ?? '2026';
  return `${day} ${month} ${year}`;
}

/**
 * Checks whether coordinates fall within the greater Kolkata / Howrah delivery basin.
 */
export function isWithinKolkataServiceArea(coords: { lat: number; lng: number }): boolean {
  return coords.lat >= 22.35 && coords.lat <= 22.8 && coords.lng >= 88.15 && coords.lng <= 88.65;
}
