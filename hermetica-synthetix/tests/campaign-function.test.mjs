import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { composeCampaign } from '../server/src/lib/campaign.ts';

const entry = fileURLToPath(new URL('../server/src/routes/functions/synthetix/generateCampaignKit.ts', import.meta.url));
const edition = 'selfhost';
const brief = { campaign_name: 'Paper studio', campaign_goal: 'Collect enquiries', launch_date: '2028-02-29', platforms: ['linkedin', 'twitter', 'tiktok'] };

async function loadHandler() {
  const adapter = { name: 'function-test-adapter', setup(builder) {
    builder.onResolve({ filter: /^(npm:@base44\/sdk@.*|\.\.\/registry\.js)$/ }, () => ({ path: 'adapter', namespace: 'fixture' }));
    builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents:
      'export const createClientFromRequest = () => globalThis.campaignTest.client;' +
      'export const registerFunction = (name, handler) => { globalThis.campaignTest.handler = handler; };' }));
  } };
  const built = await build({ entryPoints: [entry], platform: 'node', format: 'esm', bundle: true, write: false, plugins: [adapter] });
  await import('data:text/javascript;base64,' + Buffer.from(built.outputFiles[0].contents).toString('base64'));
}

test('native campaign handler validates previews and hosted responses before creating a campaign', async (t) => {
  const originalFetch = globalThis.fetch;
  const originalDeno = globalThis.Deno;
  const key = process.env.OPENAI_API_KEY;
  const events = [];
  const fixture = { user: { id: 'fixture-user' }, providerCalls: 0 };
  fixture.client = { auth: { me: () => fixture.user }, asServiceRole: { entities: {} } };
  for (const entity of ['RenderJob', 'Campaign', 'GeneratedAsset']) {
    fixture.client.asServiceRole.entities[entity] = {
      create: async data => {
        events.push({ entity, action: 'create', data });
        return { id: entity + '-' + events.length, ...data };
      },
      update: async (id, data) => {
        events.push({ entity, action: 'update', data, id });
        return { id, ...data };
      },
    };
  }
  fixture.client.entities = { ...fixture.client.asServiceRole.entities, RileyProject: { get: async () => ({ created_by_id: 'fixture-owner' }) } };
  globalThis.campaignTest = fixture;
  globalThis.Deno = { serve: fn => { fixture.handler = fn; }, env: { get: name => process.env[name] } };
  globalThis.fetch = async (url, init) => {
    assert.equal(url, 'https://api.openai.com/v1/chat/completions');
    fixture.providerCalls++;
    fixture.prompt = JSON.parse(init.body).messages[0].content;
    return Response.json({ choices: [{ message: { content: fixture.raw } }] });
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
    if (originalDeno === undefined) delete globalThis.Deno; else globalThis.Deno = originalDeno;
    if (key === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = key;
    delete globalThis.campaignTest;
  });
  await loadHandler();
  async function invoke(body) {
    if (edition === 'managed') {
      const response = await fixture.handler(new Request('https://fixture.invalid/campaign', { method: 'POST', body: JSON.stringify(body) }));
      return { status: response.status, data: await response.json() };
    }
    const result = { status: 200 };
    const res = { status(code) { result.status = code; return this; }, json(data) { result.data = data; return this; } };
    await fixture.handler({ body }, res, fixture.client);
    return result;
  }
  delete process.env.OPENAI_API_KEY;
  fixture.user = null;
  assert.equal((await invoke(brief)).status, 401);
  fixture.user = { id: 'fixture-user' };
  for (const generation_mode of [undefined, 'brief']) {
    const response = await invoke({ ...brief, generation_mode });
    assert.equal(response.status, 200);
    assert.equal(response.data.persisted, false);
    assert.equal(response.data.assets_created, 0);
    assert.ok(response.data.kit.twitter_post);
  }
  assert.equal((await invoke({ ...brief, generation_mode: 'openai' })).status, 422);
  assert.equal((await invoke({ ...brief, generation_mode: 'other' })).status, 400);
  assert.equal((await invoke(null)).status, 400);
  assert.equal((await invoke({ ...brief, platforms: [] })).status, 400);
  process.env.OPENAI_API_KEY = 'fixture-value-never-sent';
  assert.equal((await invoke({ ...brief, generation_mode: 'brief' })).data.persisted, false);
  assert.deepEqual(events, []);
  assert.equal(fixture.providerCalls, 0);

  assert.equal((await invoke({ ...brief, generation_mode: 'openai', project_id: 'unavailable' })).status, 404);
  assert.equal(fixture.providerCalls, 0);
  assert.deepEqual(events, []);

  for (const raw of ['invalid', JSON.stringify({ facebook_post: 'Unselected copy' })]) {
    events.length = 0;
    fixture.raw = raw;
    assert.equal((await invoke({ ...brief, generation_mode: 'openai' })).status, 502);
    assert.equal(events.at(-1).data.status, 'failed');
    assert.ok(events.every(event => event.entity === 'RenderJob'));
  }
  events.length = 0;
  fixture.raw = JSON.stringify({ ...composeCampaign(brief).kit, facebook_post: 'Unselected copy' });
  const response = await invoke({ ...brief, generation_mode: 'openai' });
  assert.equal(response.status, 200);
  assert.ok(response.data.campaign_id);
  assert.equal(response.data.kit.facebook_post, undefined);
  const campaignRow = events.find(event => event.entity === 'Campaign' && event.action === 'create');
  assert.equal(campaignRow.data.start_date, '2028-02-29T00:00:00.000Z');
  assert.ok(fixture.prompt.includes('linkedin_post') && !fixture.prompt.includes('facebook_post'));
  const created = events.filter(event => event.entity === 'GeneratedAsset' && event.action === 'create');
  assert.equal(created.length, 4);
  assert.equal(response.data.assets_created, created.length);
  for (const channel of ['LinkedIn', 'Twitter', 'TikTok']) assert.ok(created.some(event => event.data.name.includes(channel)));
  assert.equal(events.at(-1).data.status, 'completed');
  events.length = 0;
  fixture.raw = JSON.stringify({ facebook_post: 'Existing client copy' });
  const legacy = await invoke(brief);
  assert.equal(legacy.status, 200);
  assert.equal(legacy.data.assets_created, 1);

  events.length = 0;
  const save = fixture.client.entities.GeneratedAsset.create;
  let attempts = 0;
  fixture.client.entities.GeneratedAsset.create = async data => {
    if (++attempts === 2) throw Error('storage unavailable');
    return save(data);
  };
  fixture.raw = JSON.stringify(composeCampaign(brief).kit);
  const interrupted = await invoke({ ...brief, generation_mode: 'openai' });
  assert.equal(interrupted.status, 500);
  assert.equal(interrupted.data.assets_created, 1);
  assert.ok(interrupted.data.campaign_id);
  assert.ok(events.some(event => event.entity === 'RenderJob' && event.data.status === 'failed'));
  assert.ok(events.some(event => event.entity === 'Campaign' && event.data.status === 'paused' && event.data.asset_ids.length === 1));
});
