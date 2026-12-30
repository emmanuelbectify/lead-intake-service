import { signPayload } from '../src/webhooks/signature.js';

/**
 * Sends a handful of varied, signed `call.ended` webhooks for both demo tenants,
 * so the dashboard has realistic data to show.
 * Usage: npm run seed   (server must be running with the same WEBHOOK_SECRET)
 */
const baseUrl = process.env.BASE_URL ?? 'http://localhost:3000';
const secret = process.env.WEBHOOK_SECRET ?? 'replace-with-a-long-random-string';

type Turn = [speaker: 'agent' | 'caller', text: string];

interface DemoCall {
  tenantId: string;
  from: string;
  durationSec: number;
  minutesAgo: number;
  turns: Turn[];
}

const calls: DemoCall[] = [
  {
    tenantId: 'acme-law',
    from: '+19155550123',
    durationSec: 190,
    minutesAgo: 4,
    turns: [
      ['agent', 'Thanks for calling Acme Law, how can I help?'],
      ['caller', 'I was in a car accident yesterday and I need a lawyer.'],
      ['caller', 'My name is Maria Lopez, my email is maria.lopez@example.com.'],
      ['caller', 'It is urgent, can I book a consultation today?'],
    ],
  },
  {
    tenantId: 'acme-law',
    from: '+19155550456',
    durationSec: 145,
    minutesAgo: 38,
    turns: [
      ['agent', 'Acme Law, how can we help?'],
      ['caller', 'I need help with a contract dispute with one of our suppliers.'],
      ['caller', 'This is David Chen, I run a small manufacturing company.'],
      ['caller', 'We have a budget set aside for legal fees. Can I schedule a meeting next week?'],
      ['caller', 'You can reach me at david.chen@example.com.'],
    ],
  },
  {
    tenantId: 'acme-law',
    from: '+19155550789',
    durationSec: 75,
    minutesAgo: 95,
    turns: [
      ['agent', 'Acme Law, how can I help?'],
      ['caller', 'I have some questions about writing a will for my family.'],
      ['caller', "I'm Sarah Kim."],
      ['caller', 'No rush, I am just looking for information right now.'],
    ],
  },
  {
    tenantId: 'acme-law',
    from: '+19155550111',
    durationSec: 14,
    minutesAgo: 180,
    turns: [
      ['agent', 'Acme Law, how can I help?'],
      ['caller', 'Sorry, wrong number.'],
    ],
  },
  {
    tenantId: 'acme-law',
    from: '+19155550222',
    durationSec: 130,
    minutesAgo: 320,
    turns: [
      ['agent', 'Acme Law, how can I help?'],
      ['caller', 'I was injured at work and my employer is not paying my medical bills.'],
      ['caller', 'My name is Luis Ortega.'],
      ['caller', 'It is pretty urgent, I would like an appointment this week.'],
    ],
  },
  {
    tenantId: 'brightside-realty',
    from: '+19155550333',
    durationSec: 160,
    minutesAgo: 12,
    turns: [
      ['agent', 'Brightside Realty, how can I help?'],
      ['caller', 'We want to buy a three bedroom house on the west side.'],
      ['caller', 'This is Ana Torres.'],
      ['caller', 'Our budget is around 350 thousand and we are pre-approved. Can we schedule a showing?'],
      ['caller', 'My email is ana.torres@example.com.'],
    ],
  },
  {
    tenantId: 'brightside-realty',
    from: '+19155550444',
    durationSec: 90,
    minutesAgo: 140,
    turns: [
      ['agent', 'Brightside Realty, how can I help?'],
      ['caller', 'I am thinking about selling my condo sometime next year.'],
      ['caller', "I'm Mark Wilson."],
    ],
  },
];

// Oldest first, so the newest call ends up at the top of the dashboard.
const ordered = [...calls].sort((x, y) => y.minutesAgo - x.minutesAgo);
for (const [index, demo] of ordered.entries()) {
  const endedAt = new Date(Date.now() - demo.minutesAgo * 60_000);
  const startedAt = new Date(endedAt.getTime() - demo.durationSec * 1000);
  const id = `seed_${Date.now()}_${index}`;
  const step = Math.floor((demo.durationSec * 1000) / demo.turns.length);
  const event = {
    eventId: `evt_${id}`,
    type: 'call.ended',
    tenantId: demo.tenantId,
    call: {
      id: `call_${id}`,
      direction: 'inbound',
      from: demo.from,
      to: '+19155550999',
      startedAt: startedAt.toISOString(),
      endedAt: endedAt.toISOString(),
      transcript: demo.turns.map(([speaker, text], i) => ({ speaker, text, startMs: i * step })),
    },
  };
  const body = JSON.stringify(event);
  const res = await fetch(`${baseUrl}/webhooks/call-ended`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-signature': signPayload(secret, body, Math.floor(Date.now() / 1000)) },
    body,
  });
  console.log(`${demo.tenantId.padEnd(18)} ${demo.from}  ->  ${res.status}`);
  await new Promise((r) => setTimeout(r, 50));
}
console.log('\nOpen http://localhost:3000 and sign in with dev-key-acme or dev-key-brightside.');
