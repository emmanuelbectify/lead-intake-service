import { createServer } from 'node:http';
import { verifySignature } from '../src/webhooks/signature.js';

/**
 * Pretends to be a tenant's CRM: receives `lead.qualified` events and verifies their signature.
 * Usage: OUTBOUND_WEBHOOK_SECRET=... npm run receiver
 * Then start the service with TENANT_WEBHOOK_URLS=acme-law=http://localhost:4000/hooks/leads
 */
const secret = process.env.OUTBOUND_WEBHOOK_SECRET ?? 'outbound-secret-change-me-123';
const port = Number(process.env.RECEIVER_PORT ?? 4000);

createServer((req, res) => {
  let body = '';
  req.on('data', (chunk) => (body += chunk));
  req.on('end', () => {
    const check = verifySignature(secret, body, req.headers['x-signature'] as string | undefined);
    if (!check.valid) {
      console.log(`Rejected event: ${check.reason}`);
      res.writeHead(401).end();
      return;
    }
    const event = JSON.parse(body);
    const { extracted, qualification } = event.lead;
    console.log(`✔ ${event.type} for ${event.tenantId}: ${extracted.name ?? 'Unknown'} (${qualification.tier}, ${qualification.score}) — ${extracted.intent}`);
    res.writeHead(200).end();
  });
}).listen(port, () => console.log(`Webhook receiver listening on http://localhost:${port}`));
