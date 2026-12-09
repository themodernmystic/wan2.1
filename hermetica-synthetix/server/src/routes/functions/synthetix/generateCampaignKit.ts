// Ported from synthetix-ai/base44/functions/generateCampaignKit/entry.ts
import { registerFunction } from '../registry.js';
import { composeCampaign, hostedPrompt, previewResult, readHostedKit } from '../../../lib/campaign.js';

registerFunction('generateCampaignKit', async (req, res, base44) => {
  const user = await base44.auth.me();
  if (!user) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }

  const payload = req.body;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) ||
      (payload.generation_mode !== undefined && !['brief', 'openai'].includes(payload.generation_mode))) {
    res.status(400).json({ success: false, error: 'Invalid campaign request or generation mode.' });
    return;
  }
  const OPENAI_KEY = payload.generation_mode === 'brief' ? undefined : process.env.OPENAI_API_KEY;
  let requestedDraft = null;
  try {
    if (payload.generation_mode !== undefined || !OPENAI_KEY) requestedDraft = composeCampaign(payload);
  } catch (error) {
    res.status(400).json({ success: false, error: error instanceof Error ? error.message : 'Invalid campaign brief.' });
    return;
  }
  if (requestedDraft && payload.generation_mode !== 'openai') {
    res.json(previewResult(requestedDraft));
    return;
  }
  const { project_id, campaign_name, campaign_goal, offer, audience, tone, platforms = ['facebook', 'instagram', 'email'], cta, launch_date } = requestedDraft?.brief ?? payload;

  if (!campaign_name || !campaign_goal) {
    res.status(400).json({ error: 'Missing required fields: campaign_name, campaign_goal' });
    return;
  }

  if (!OPENAI_KEY) {
    res.status(422).json({ success: false, error: 'OPENAI_API_KEY not configured.', missing_provider_key: 'OPENAI_API_KEY' });
    return;
  }

  const startDate = new Date(launch_date || new Date().toISOString().slice(0, 10));
  if (!Number.isFinite(startDate.getTime())) {
    res.status(400).json({ success: false, error: 'Enter a valid launch date.' });
    return;
  }

  if (project_id) {
    const project = await base44.entities.RileyProject.get(project_id).catch(() => null);
    if (!project || (user.role !== 'admin' && project.created_by_id !== user.id)) {
      res.status(404).json({ success: false, error: 'Workspace project unavailable.' });
      return;
    }
  }
  const entities = requestedDraft ? base44.entities : base44.asServiceRole.entities;

  const job = await entities.RenderJob.create({
    job_name: `Campaign Kit: ${campaign_name}`,
    job_type: 'campaign_generation',
    status: 'processing',
    project_id,
    provider: 'openai',
    model: 'gpt-4o',
    started_at: new Date().toISOString(),
    progress_percent: 10
  });

  const kitPrompt = requestedDraft ? hostedPrompt(requestedDraft) : `You are a world-class campaign strategist for Hermetica Holdings. Brand: premium, direct, warm, mystical but grounded, ethical, Australian.

Generate a complete campaign kit:
Campaign: ${campaign_name}
Goal: ${campaign_goal}
Offer: ${offer || campaign_goal}
Audience: ${audience || 'General audience'}
Tone: ${tone || 'Premium, warm, direct'}
Platforms: ${platforms.join(', ')}
CTA: ${cta || 'Learn More'}
Launch: ${launch_date || 'Immediate'}

Return JSON:
{
  "facebook_post": "...",
  "instagram_caption": "...",
  "instagram_story_copy": "...",
  "email_subject": "...",
  "email_body": "...",
  "landing_page_copy": {"headline": "...", "subheadline": "...", "body": "..."},
  "press_release": "...",
  "ad_copy_short": "...",
  "ad_copy_long": "...",
  "image_generation_prompts": ["...","...","..."],
  "short_video_script": "...",
  "cta_variations": ["...","...","..."],
  "hashtags": ["...","..."],
  "campaign_summary": "..."
}`;

  const t0 = Date.now();
  let aiResp: any, aiData: any;
  try {
    aiResp = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${OPENAI_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'gpt-4o',
        messages: [{ role: 'user', content: kitPrompt }],
        response_format: { type: 'json_object' },
        temperature: 0.75
      })
    });
    aiData = await aiResp.json();
  } catch (e: any) {
    await entities.RenderJob.update(job.id, { status: 'failed', error_message: e.message });
    res.status(500).json({ success: false, error: e.message });
    return;
  }

  const duration = Date.now() - t0;

  if (!aiResp.ok || aiData.error) {
    const errMsg = aiData.error?.message || 'OpenAI API error';
    await entities.RenderJob.update(job.id, { status: 'failed', error_message: errMsg });
    res.status(422).json({ success: false, error: errMsg });
    return;
  }

  let kit: any;
  try {
    kit = readHostedKit(JSON.parse(aiData.choices?.[0]?.message?.content ?? ''), requestedDraft);
  } catch {
    const error = 'The hosted model returned an invalid campaign kit.';
    await entities.RenderJob.update(job.id, { status: 'failed', error_message: error });
    res.status(502).json({ success: false, error });
    return;
  }

  const kitItems = [
    { key: 'facebook_post', name: `${campaign_name} — Facebook Post`, type: 'social_post' },
    { key: 'instagram_caption', name: `${campaign_name} — Instagram Caption`, type: 'social_post' },
    { key: 'email_body', name: `${campaign_name} — Email`, type: 'email' },
    { key: 'press_release', name: `${campaign_name} — Press Release`, type: 'other' },
    { key: 'ad_copy_long', name: `${campaign_name} — Ad Copy`, type: 'ad' }
  ];

  if (requestedDraft) kitItems.push(
    { key: 'twitter_post', name: campaign_name + ' — X / Twitter Post', type: 'social_post' },
    { key: 'linkedin_post', name: campaign_name + ' — LinkedIn Post', type: 'social_post' },
    { key: 'short_video_script', name: campaign_name + ' — TikTok Script', type: 'social_post' },
  );
  const assetIds: string[] = [];
  let campaignId: string | null = null;
  try {
    const created = await entities.Campaign.create({
      name: campaign_name,
      project_id,
      status: 'planning',
      campaign_type: 'launch',
      core_message: campaign_goal,
      audience,
      channels: platforms,
      start_date: startDate.toISOString(),
      asset_ids: []
    });
    campaignId = created.id;

    for (const item of kitItems) {
      if (kit[item.key]) {
        const asset = await entities.GeneratedAsset.create({
          name: item.name,
          asset_type: item.type,
          status: 'ready',
          project_id,
          prompt: campaign_goal,
          provider: 'openai',
          model: 'gpt-4o',
          source_data: JSON.stringify({ content: kit[item.key], campaign_id: campaignId }),
          version: 1
        });
        assetIds.push(asset.id);
      }
    }

    await entities.Campaign.update(campaignId, { status: 'active', asset_ids: assetIds });

    await entities.RenderJob.update(job.id, {
      status: 'completed',
      completed_at: new Date().toISOString(),
      duration_ms: duration,
      progress_percent: 100,
      response_payload: JSON.stringify({ campaign_id: campaignId, assets_created: assetIds.length })
    });
  } catch {
    const message = 'The hosted copy was generated, but the workspace save was interrupted.';
    const details = { campaign_id: campaignId, asset_ids: assetIds, assets_created: assetIds.length };
    const updates = [entities.RenderJob.update(job.id, {
      status: 'failed', completed_at: new Date().toISOString(), error_message: message,
      response_payload: JSON.stringify(details),
    })];
    if (campaignId) updates.push(entities.Campaign.update(campaignId, { status: 'paused', asset_ids: assetIds }));
    await Promise.allSettled(updates);
    res.status(500).json({ success: false, error: message, render_job_id: job.id, ...details });
    return;
  }

  res.json({
    success: true,
    render_job_id: job.id,
    campaign_id: campaignId,
    asset_ids: assetIds,
    kit,
    assets_created: assetIds.length,
    duration_ms: duration
  });
});
