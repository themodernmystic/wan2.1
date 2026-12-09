import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { channels, composeCampaign, editSection, hostedPrompt, markdown, normalizeBrief, openDraft,
  previewResult, readHostedKit, readKit, sections, serializeDraft } from '../server/src/lib/campaign.ts';
import { refineWithOllama } from '../web/src/lib/campaignWorkspace.ts';

const brief = {
  campaign_name: 'Paper Lantern Studio', campaign_goal: 'Internal acquisition objective',
  audience: 'Sydney artists', offer: 'Paper lantern workshop for A$49',
  cta: 'Book at https://example.invalid/Workshop', platforms: ['linkedin', 'email'],
};
const baseline = () => composeCampaign(brief);
const labels = {
  facebook: 'facebook_post', instagram: 'instagram_caption', twitter: 'twitter_post',
  linkedin: 'linkedin_post', tiktok: 'short_video_script', email: 'email_body', press: 'press_release',
};

test('each individual channel produces usable copy and excludes the other channel outputs', () => {
  for (const channel of Object.keys(channels)) {
    const draft = composeCampaign({ ...brief, platforms: [channel] });
    assert.match(draft.kit[labels[channel]], /Paper lantern|Paper Lantern/);
    for (const other of Object.keys(channels).filter((key) => key !== channel)) assert.equal(draft.kit[labels[other]], undefined);
    assert.equal(draft.kit.campaign_summary, brief.campaign_goal);
    for (const section of sections(draft.kit).filter((s) => s.key !== 'campaign_summary')) {
      assert.ok(!section.text.includes(brief.campaign_goal));
    }
  }
});

test('duplicates collapse, omitted channels default, and valid leap dates are accepted', () => {
  assert.deepEqual(normalizeBrief({ ...brief, platforms: ['email', 'email'], launch_date: '2028-02-29' }).platforms, ['email']);
  assert.deepEqual(normalizeBrief({ ...brief, platforms: undefined }).platforms, ['facebook', 'instagram', 'email']);
  assert.match(composeCampaign({ ...brief, cta: '' }).kit.email_body, /Ask for details/);
});
test('rejects blank, oversized, unsupported and invalid-date inputs', () => {
  for (const changes of [{ campaign_name: ' ' }, { campaign_name: 'x'.repeat(161) }, { campaign_goal: '' },
    { platforms: [] }, { platforms: ['unknown'] }, { platforms: {} }, { offer: 5 },
    { launch_date: '2027-02-29' }, { launch_date: '2027-2-02' }]) {
    assert.throws(() => composeCampaign({ ...brief, ...changes }));
  }
});
test('all channels, landing copy, lists and tone reach the exported Markdown', () => {
  const kit = composeCampaign({ ...brief, platforms: Object.keys(channels), tone: 'Urgent, action-driven' });
  assert.match(kit.kit.facebook_post, /Take a look at/);
  const output = markdown(kit);
  for (const section of sections(kit.kit)) {
    assert.ok(output.includes('## ' + section.title + '\n\n' + section.text));
  }
});
test('long Unicode short-form copy keeps its complete call to action within the channel limit', () => {
  const cta = 'Contact our team at https://example.invalid/Workshop';
  const draft = composeCampaign({ ...brief, platforms: ['twitter'], offer: '🌿 lantern '.repeat(100), cta });
  assert.ok(Array.from(draft.kit.twitter_post).length <= 260);
  assert.ok(draft.kit.twitter_post.endsWith(cta));
});
test('section edits and local model metadata round-trip through a portable draft', () => {
  const template = baseline();
  const edit = editSection(template, 'landing_page_copy.body', 'Bring a notebook.');
  const draft = { ...edit, method: 'ollama', model: 'demo', revised_sections: ['email_subject'] };
  assert.deepEqual(openDraft(serializeDraft(draft)), draft);
  assert.notEqual(template.kit.landing_page_copy.body, 'Bring a notebook.');
  const untrusted = { ...draft, campaign_id: 'foreign', assets_created: 5, kit: { ...draft.kit, unsafe: 'ignored' } };
  const imported = openDraft(JSON.stringify(untrusted));
  assert.equal(imported.campaign_id, undefined);
  assert.equal(imported.kit.unsafe, undefined);
  assert.equal(previewResult(imported).persisted, false);
  assert.equal(previewResult(imported).assets_created, 0);
});
test('invalid sections, oversized UTF-8 files and unsupported draft versions are rejected', () => {
  assert.throws(() => editSection(baseline(), 'linkedin_post', ' '));
  assert.throws(() => editSection(baseline(), 'invalid', 'ok'));
  assert.throws(() => openDraft(JSON.stringify({ ...baseline(), version: 2 })));
  assert.throws(() => openDraft(JSON.stringify({ ...baseline(), revised_sections: ['something-else'] })));
  assert.throws(() => openDraft('界'.repeat(180000)), /512 KiB/);
  assert.throws(() => readKit({ campaign_summary: 'only' }));
  assert.throws(() => readKit({ hashtags: [{}] }));
});
test('explicit hosted responses must supply all requested sections and omit unrequested content', () => {
  const draft = baseline();
  assert.ok(hostedPrompt(draft).includes('linkedin_post'));
  assert.ok(!hostedPrompt(draft).includes('"project_id"'));
  const clean = readHostedKit({ ...draft.kit, twitter_post: 'unselected' }, draft);
  assert.deepEqual(clean, draft.kit);
  const incomplete = { ...draft.kit, linkedin_post: '' };
  assert.throws(() => readHostedKit(incomplete, draft), /omitted/);
  assert.throws(() => readHostedKit({ ...draft.kit, landing_page_copy: { headline: 'x' } }, draft), /omitted/);
  assert.deepEqual(readHostedKit({ email_body: 'Legacy e-mail' }), { email_body: 'Legacy e-mail' });
});

function mockOllama(reply, metadata = { details: { format: 'gguf' }, capabilities: ['completion'] }) {
  const requests = [];
  return { requests, request: async (url, init) => {
    requests.push({ url, body: JSON.parse(init.body) });
    assert.ok(url.startsWith('http://127.0.0.1:11434/api/'));
    assert.equal(init.redirect, 'error');
    assert.equal(init.credentials, 'omit');
    const value = url.endsWith('/show') ? metadata : await reply(JSON.parse(init.body), requests.length - 2);
    return Response.json(value);
  } };
}
function proposals(body, edits = {}) {
  return { message: { content: JSON.stringify({ ...JSON.parse(body.messages[1].content).requested_copy, ...edits }) } };
}
test('local refinement records real edits and filters new prices, removed CTAs and changed links', async () => {
  const copies = ['For artists. An A$490 workshop.', 'An A$49 paper lantern workshop.', 'For A$49. Book at https://example.invalid/workshop',
    'Guaranteed results for A$49. ' + brief.cta];
  for (const linkedin_post of copies) {
    const mock = mockOllama((body) => proposals(body, { linkedin_post, email_subject: 'Meet Paper Lantern Studio' }));
    const result = await refineWithOllama(baseline(), 'local-demo', mock.request);
    assert.deepEqual(result.revised, ['email_subject']);
    assert.equal(result.draft.kit.linkedin_post, baseline().kit.linkedin_post);
    assert.equal(result.draft.method, 'ollama');
    assert.ok(result.warnings.length);
  }
});
test('remote models are refused before sending any campaign details', async () => {
  const mock = mockOllama(() => { throw Error('unexpected'); }, { remote_host: 'remote', details: { format: 'gguf' }, capabilities: ['completion'] });
  await assert.rejects(refineWithOllama(baseline(), 'remote', mock.request), /installed local/);
  assert.equal(mock.requests.length, 1);
  assert.deepEqual(mock.requests[0].body, { model: 'remote' });
});
test('a later local model failure preserves accepted edits and the other original sections', async () => {
  const mock = mockOllama((body, i) => {
    if (i === 1) throw Error('stopped');
    return proposals(body, { email_subject: 'Meet Paper Lantern Studio' });
  });
  const result = await refineWithOllama(baseline(), 'local', mock.request);
  assert.deepEqual(result.revised, ['email_subject']);
  assert.match(result.warnings[0], /stopped/);
  assert.equal(result.draft.kit.linkedin_post, baseline().kit.linkedin_post);
});
test('empty or unusable local suggestions keep a usable brief-based draft', async () => {
  const mock = mockOllama(() => ({ message: { content: '{}' } }));
  const result = await refineWithOllama(baseline(), 'local', mock.request);
  assert.equal(result.draft.method, 'brief');
  assert.equal(result.revised.length, 0);
  assert.match(result.warnings.join(' '), /no usable/);
});
test('a pipeline can generate editable JSON or Markdown without credentials or npm installation', () => {
  const run = (args, input) => spawnSync(process.execPath, [new URL('../scripts/campaign-kit.mjs', import.meta.url).pathname, ...args], {
    input, encoding: 'utf8', env: { PATH: process.env.PATH },
  });
  const json = run([], JSON.stringify(brief));
  assert.equal(json.status, 0, json.stderr);
  assert.equal(openDraft(json.stdout).brief.campaign_name, brief.campaign_name);
  const md = run(['--format', 'markdown'], JSON.stringify(brief));
  assert.match(md.stdout, /## LinkedIn post/);
  assert.equal(run([], '{}').status, 2);
  assert.equal(run(['--format', 'xml'], JSON.stringify(brief)).status, 2);
});
