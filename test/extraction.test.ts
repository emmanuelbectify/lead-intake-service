import { describe, expect, it, vi } from 'vitest';
import { AnthropicExtractor } from '../src/extraction/anthropicExtractor.js';
import { FallbackExtractor } from '../src/extraction/fallbackExtractor.js';
import { RuleBasedExtractor } from '../src/extraction/ruleBasedExtractor.js';
import { makeCallEvent, sampleExtracted } from './fixtures.js';

const transcript = makeCallEvent().call.transcript;

describe('RuleBasedExtractor', () => {
  it('pulls contact details, urgency and appointment intent from the caller', async () => {
    const lead = await new RuleBasedExtractor().extract(transcript);
    expect(lead.name).toBe('Maria Lopez');
    expect(lead.email).toBe('maria.lopez@example.com');
    expect(lead.urgency).toBe('high');
    expect(lead.wantsAppointment).toBe(true);
    expect(lead.intent).toContain('car accident');
  });

  it('matches signal words only at the start of a word', async () => {
    const extract = (text: string) => new RuleBasedExtractor().extract([{ speaker: 'caller', text, startMs: 0 }]);

    // "book" inside Facebook or notebook is not a request for an appointment.
    const noSignals = await extract('I saw your ad on Facebook while writing in my notebook.');
    expect(noSignals.wantsAppointment).toBe(false);
    expect(noSignals.urgency).toBe('low');

    // Other forms of the same word still count.
    const signals = await extract('I would like to make a booking, it is urgently needed.');
    expect(signals.wantsAppointment).toBe(true);
    expect(signals.urgency).toBe('high');
  });

  it('ignores what the agent says when extracting caller details', async () => {
    const lead = await new RuleBasedExtractor().extract([
      { speaker: 'agent', text: 'This is Sam from support, email me at sam@company.com', startMs: 0 },
      { speaker: 'caller', text: 'Hi, I just have a question about pricing.', startMs: 3000 },
    ]);
    expect(lead.name).toBeNull();
    expect(lead.email).toBeNull();
  });
});

const okResponse = (input: unknown) =>
  new Response(JSON.stringify({ content: [{ type: 'tool_use', name: 'record_lead', input }] }), { status: 200 });

describe('AnthropicExtractor', () => {
  it('forces a structured tool call and returns validated data', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(okResponse(sampleExtracted));
    const extractor = new AnthropicExtractor({ apiKey: 'k', model: 'test-model', fetchImpl });

    await expect(extractor.extract(transcript)).resolves.toEqual(sampleExtracted);

    const [, init] = fetchImpl.mock.calls[0]!;
    const body = JSON.parse(init.body);
    expect(body.model).toBe('test-model');
    expect(body.tool_choice).toEqual({ type: 'tool', name: 'record_lead' });
    expect(body.messages[0].content).toContain('Maria Lopez');
  });

  it('rejects model output that does not match the schema', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(okResponse({ ...sampleExtracted, urgency: 'extreme' }));
    const extractor = new AnthropicExtractor({ apiKey: 'k', model: 'm', fetchImpl });
    await expect(extractor.extract(transcript)).rejects.toThrow();
  });

  it('surfaces API errors so the job can be retried', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response('overloaded', { status: 529 }));
    const extractor = new AnthropicExtractor({ apiKey: 'k', model: 'm', fetchImpl });
    await expect(extractor.extract(transcript)).rejects.toThrow('Anthropic API error 529');
  });
});

describe('FallbackExtractor', () => {
  const failing = { extract: vi.fn().mockRejectedValue(new Error('Claude API timed out')) };

  it('uses the primary extractor when it works', async () => {
    const primary = { extract: vi.fn().mockResolvedValue(sampleExtracted) };
    const fallback = { extract: vi.fn() };
    await expect(new FallbackExtractor(primary, fallback).extract(transcript)).resolves.toEqual(sampleExtracted);
    expect(fallback.extract).not.toHaveBeenCalled();
  });

  it('falls back to the rules when the primary fails, and reports it', async () => {
    const onFallback = vi.fn();
    const lead = await new FallbackExtractor(failing, new RuleBasedExtractor(), { onFallback }).extract(transcript);
    expect(lead.name).toBe('Maria Lopez');
    expect(onFallback).toHaveBeenCalledWith(expect.objectContaining({ message: 'Claude API timed out' }));
  });

  it('throws when both fail, so the queue can retry the job', async () => {
    const alsoFailing = { extract: vi.fn().mockRejectedValue(new Error('rules broke')) };
    await expect(new FallbackExtractor(failing, alsoFailing).extract(transcript)).rejects.toThrow('rules broke');
  });
});
