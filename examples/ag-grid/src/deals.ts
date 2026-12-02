// 500 deals in a B2B sales pipeline, generated from a fixed seed so every run
// shows the same data.

export type Deal = {
  id: string;
  account: string;
  owner: string;
  region: Region;
  country: string;
  industry: string;
  plan: Plan;
  stage: Stage;
  seats: number;
  /** Percent off list price. */
  discount: number;
  /** Annual recurring revenue in US dollars. */
  arr: number;
  /** `YYYY-MM-DD`. */
  closeDate: string;
};

export const REGIONS = ['Americas', 'EMEA', 'APAC'] as const;
export type Region = (typeof REGIONS)[number];
export const PLANS = ['Starter', 'Growth', 'Enterprise'] as const;
export type Plan = (typeof PLANS)[number];
export const OPEN_STAGES = ['Discovery', 'Proposal', 'Negotiation'] as const;
export const STAGES = [...OPEN_STAGES, 'Closed won', 'Closed lost'] as const;
export type Stage = (typeof STAGES)[number];

/** The pipeline is a snapshot taken on this day: closed deals before it, open ones after. */
export const AS_OF = '2026-12-02';

const COUNTRIES: Record<Region, string[]> = {
  Americas: ['United States', 'United States', 'United States', 'Canada', 'Brazil', 'Mexico'],
  EMEA: ['United Kingdom', 'Germany', 'France', 'Netherlands', 'Sweden', 'Spain'],
  APAC: ['Japan', 'Australia', 'Singapore', 'India'],
};
const OWNERS: Record<Region, string[]> = {
  Americas: ['Maya Okafor', 'Daniel Reyes', 'Priya Natarajan', 'Tom Whitfield'],
  EMEA: ['Lena Hoffmann', 'Julien Marchand', 'Sofia Lindqvist', 'Oliver Grant'],
  APAC: ['Kenji Watanabe', 'Aisha Rahman'],
};
const INDUSTRIES = [
  'Retail',
  'Healthcare',
  'Finance',
  'Manufacturing',
  'Software',
  'Logistics',
  'Education',
];
const NAME_FIRST = [
  'Northwind',
  'Bluebird',
  'Harbor',
  'Quarry',
  'Lumen',
  'Cobalt',
  'Juniper',
  'Granite',
  'Meridian',
  'Fieldstone',
  'Kestrel',
  'Alder',
  'Brightwater',
  'Copperline',
  'Driftwood',
  'Evergreen',
  'Foxglove',
  'Ironbridge',
  'Larkspur',
  'Marlow',
  'Oakhurst',
  'Pinecrest',
  'Redwood',
  'Saltmarsh',
  'Tidewater',
  'Vantage',
  'Westbrook',
  'Yarrow',
  'Ashford',
  'Beacon',
  'Cedar',
  'Halcyon',
  'Orchard',
  'Summit',
];
const NAME_SECOND = [
  'Logistics',
  'Health',
  'Foods',
  'Analytics',
  'Partners',
  'Labs',
  'Retail',
  'Capital',
  'Systems',
  'Freight',
  'Clinics',
  'Learning',
  'Supply',
  'Robotics',
  'Insurance',
  'Outfitters',
];
const PRICE_PER_SEAT: Record<Plan, number> = { Starter: 360, Growth: 540, Enterprise: 720 };

function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function generate(): Deal[] {
  const random = mulberry32(20261202);
  const int = (min: number, max: number) => min + Math.floor(random() * (max - min + 1));
  const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)] as T;
  const start = Date.UTC(2025, 0, 6);
  const end = Date.UTC(2027, 11, 31);
  const day = 86_400_000;

  const deals: Deal[] = [];
  for (let i = 0; i < 500; i++) {
    const regionRoll = random();
    const region: Region = regionRoll < 0.45 ? 'Americas' : regionRoll < 0.8 ? 'EMEA' : 'APAC';
    const planRoll = random();
    const plan: Plan = planRoll < 0.4 ? 'Starter' : planRoll < 0.78 ? 'Growth' : 'Enterprise';
    const seats =
      plan === 'Starter' ? int(5, 40) : plan === 'Growth' ? int(25, 200) : int(150, 1800);
    const discount = plan === 'Starter' ? int(0, 10) : plan === 'Growth' ? int(0, 20) : int(5, 30);
    let arr = Math.round((seats * PRICE_PER_SEAT[plan] * (100 - discount)) / 100 / 10) * 10;
    // No deal sits exactly on a round threshold, so "over" and "at least" select the same rows.
    if (arr % 10_000 === 0) arr += 10;
    const closeDate = new Date(start + int(0, (end - start) / day) * day)
      .toISOString()
      .slice(0, 10);
    const stage: Stage =
      closeDate < AS_OF ? (random() < 0.62 ? 'Closed won' : 'Closed lost') : pick(OPEN_STAGES);
    deals.push({
      id: `GS-${String(10_000 + i * 7 + int(0, 6))}`,
      account: `${pick(NAME_FIRST)} ${pick(NAME_SECOND)}`,
      owner: pick(OWNERS[region]),
      region,
      country: pick(COUNTRIES[region]),
      industry: pick(INDUSTRIES),
      plan,
      stage,
      seats,
      discount,
      arr,
      closeDate,
    });
  }
  return deals;
}

export const deals: Deal[] = generate();
