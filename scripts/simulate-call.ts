import { signPayload } from '../src/webhooks/signature.js';

/**
 * Sends a signed, realistic `call.ended` webhook to a running server, then prints the lead.
 * Usage: npm run simulate   (server must be running with the same WEBHOOK_SECRET)
 */
const baseUrl = process.env.BASE_URL ?? 'http://localhost:3000';
const secret = process.env.WEBHOOK_SECRET ?? 'replace-with-a-long-random-string';
const apiKey = process.env.API_KEY ?? 'dev-key-acme';

const event = {
  eventId: `evt_${Date.now()}`,
  type: 'call.ended',
  tenantId: 'acme-law',
  call: {
    id: `call_${Date.now()}`,
    direction: 'inbound',
    from: '+19155550123',
    to: '+19155550999',
    startedAt: new Date(Date.now() - 190_000).toISOString(),
    endedAt: new Date().toISOString(),
    transcript: [
      { speaker: 'agent', text: 'Thanks for calling Acme Law, how can I help?', startMs: 0 },
      { speaker: 'caller', text: 'I was in a car accident yesterday and I need a lawyer.', startMs: 2500 },
      { speaker: 'agent', text: 'I am sorry to hear that. Can I get your name and email?', startMs: 7000 },
      { speaker: 'caller', text: 'My name is Maria Lopez, my email is maria.lopez@example.com.', startMs: 9500 },
      { speaker: 'caller', text: 'It is urgent, can I book a consultation today?', startMs: 15000 },
    ],
  },
};

const body = JSON.stringify(event);
const res = await fetch(`${baseUrl}/webhooks/call-ended`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-signature': signPayload(secret, body, Math.floor(Date.now() / 1000)) },
  body,
});
console.log('Webhook:', res.status, await res.json());

await new Promise((r) => setTimeout(r, 500));
const leads = await fetch(`${baseUrl}/v1/leads?limit=1`, { headers: { authorization: `Bearer ${apiKey}` } });
console.log('Latest lead:', JSON.stringify(await leads.json(), null, 2));
