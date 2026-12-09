import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Download, Megaphone, ShieldCheck } from 'lucide-react';
import { base44 } from '@/api/base44Client';
import ForgeLayout from '@/components/forge/ForgeLayout';
import ForgeCard from '@/components/forge/ForgeCard';
import ForgeButton from '@/components/forge/ForgeButton';
import { channels, composeCampaign, editSection, markdown, openDraft, readKit, refineWithOllama, sections, serializeDraft } from '@/lib/campaignWorkspace';
import './campaign-kit.css';

const tones = ['Premium, warm, direct', 'Professional, formal', 'Casual, friendly', 'Urgent, action-driven', 'Mystical, philosophical', 'Humorous, playful', 'Inspirational, motivational'];
const initial = {
  project_id: '', campaign_name: '', campaign_goal: '', offer: '', audience: '',
  tone: tones[0], platforms: ['facebook', 'instagram', 'email'], cta: '', launch_date: '',
};
const methods = { brief: 'Brief-based draft', ollama: 'Local Ollama model', openai: 'Hosted OpenAI' };

function download(draft, asJson) {
  const text = asJson ? serializeDraft(draft) : markdown(draft);
  const mime = asJson ? 'application/json' : 'text/markdown';
  const url = URL.createObjectURL(new Blob([text], { type: mime + ';charset=utf-8' }));
  const link = document.createElement('a');
  const name = draft.brief.campaign_name.replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 80);
  link.href = url;
  link.download = (name || 'campaign') + (asJson ? '.campaign.json' : '.md');
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function CampaignKit() {
  const qc = useQueryClient();
  const busy = useRef(false);
  const fileInput = useRef(null);
  const [form, setForm] = useState(initial);
  const [mode, setMode] = useState('brief');
  const [model, setModel] = useState('');
  const [working, setWorking] = useState(false);
  const [result, setResult] = useState(null);
  const [editing, setEditing] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [auditLoading, setAuditLoading] = useState(false);
  const { data: projects = [], isError: projectError } = useQuery({ queryKey: ['riley-projects-list'], queryFn: () => base44.entities.RileyProject.list() });
  const { data: campaigns = [], isError: campaignError, isPending: loadingCampaigns } = useQuery({ queryKey: ['campaigns-list'], queryFn: () => base44.entities.Campaign.list('-created_date', 10) });

  function set(key, value) { setForm((prev) => ({ ...prev, [key]: value })); }
  function toggle(channel) {
    setForm((prev) => ({ ...prev, platforms: prev.platforms.includes(channel)
      ? prev.platforms.filter((name) => name !== channel) : [...prev.platforms, channel] }));
  }

  async function generate(event) {
    event.preventDefault();
    if (busy.current || editing) return;
    busy.current = true;
    setWorking(true);
    setError('');
    setNotice('');
    try {
      let draft = composeCampaign(form);
      let saved = null;
      if (mode === 'ollama') {
        try {
          const refined = await refineWithOllama(draft, model.trim());
          draft = refined.draft;
          const count = refined.revised.length;
          setNotice([count ? `${count} ${count === 1 ? 'section revised' : 'sections revised'} by ${model.trim()}.` : '', ...refined.warnings].filter(Boolean).join(' '));
        } catch (failure) {
          setNotice('Your brief-based draft is ready. Local model unavailable. ' + failure.message);
        }
      }
      if (mode === 'openai') {
        const { data } = await base44.functions.invoke('generateCampaignKit', { ...draft.brief, generation_mode: 'openai' });
        if (!data?.success || !data.campaign_id) throw new Error(data?.error || 'The hosted campaign could not be saved.');
        draft = { ...draft, kit: readKit(data.kit), method: 'openai', model: 'gpt-4o' };
        saved = { id: data.campaign_id, count: data.assets_created };
        void qc.invalidateQueries({ queryKey: ['campaigns-list'] });
      }
      setResult({ draft, saved, imported: false, edited: false });
    } catch (failure) {
      setError(failure.message || 'The campaign could not be generated.');
    } finally {
      busy.current = false;
      setWorking(false);
    }
  }

  async function loadFile(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || busy.current || editing) return;
    busy.current = true;
    setWorking(true);
    setError('');
    setNotice('');
    try {
      if (file.size > 524288) throw new Error('Open a campaign kit file under 512 KiB.');
      const draft = openDraft(await file.text());
      // A shared file carries content. It does not establish access to its original workspace.
      setForm({ ...draft.brief, project_id: '' });
      setMode('brief');
      setResult({ draft: { ...draft, brief: { ...draft.brief, project_id: '' } }, saved: null, imported: true, edited: false });
    } catch (failure) {
      setError(failure instanceof SyntaxError ? 'This file does not contain valid campaign JSON.' : failure.message);
    } finally {
      busy.current = false;
      setWorking(false);
    }
  }

  async function runAudit() {
    if (!result?.saved) return;
    setAuditLoading(true);
    setError('');
    try {
      const response = await base44.functions.invoke('runQualityAudit', {
        project_id: result.draft.brief.project_id || 'none', audit_type: 'brand_compliance',
      });
      setNotice(`Brand audit: ${response.data.status} · ${response.data.score}/100`);
    } catch (failure) { setError(failure.message); }
    finally { setAuditLoading(false); }
  }

  function applyEdit() {
    try {
      const draft = editSection(result.draft, editing.key, editing.text);
      setResult({ ...result, draft, edited: true });
      setEditing(null);
      setError('');
      setNotice('Edit applied to the downloadable draft.');
    } catch (failure) { setError(failure.message); }
  }

  function exportDraft(asJson) {
    try { download(result.draft, asJson); }
    catch (failure) { setError(failure.message); }
  }

  async function copy(section) {
    try {
      await navigator.clipboard.writeText(section.text);
      setNotice(section.title + ' copied.');
    } catch { setError('Copy is unavailable in this browser. Select the text or download the kit.'); }
  }

  const input = (key, label, multiline = false, type = 'text') => <label className="ck-field">
    {label}
    {multiline ? <textarea value={form[key]} onChange={(e) => set(key, e.target.value)} rows={3} required={key === 'campaign_goal'} />
      : <input type={type} value={form[key]} onChange={(e) => set(key, e.target.value)} required={key === 'campaign_name'} />}
  </label>;

  return <ForgeLayout title="Campaign Kit Generator" subtitle="Create and edit campaign copy for your chosen channels">
    <div className="ck-grid">
      <div>
        <ForgeCard title="Campaign brief">
          <form className="ck-form" onSubmit={generate}>
            <label className="ck-field">Generation method
              <select value={mode} onChange={(e) => setMode(e.target.value)}>
                <option value="brief">From this brief · no API key</option>
                <option value="ollama">Local model · Ollama</option>
                <option value="openai">Hosted model · OpenAI</option>
              </select>
            </label>
            {mode === 'ollama' && <label className="ck-field">Installed local model
              <input value={model} onChange={(e) => setModel(e.target.value)} placeholder="e.g. qwen2.5:0.5b" required />
              <small>Ollama must be running on this device and allow this site's origin.</small>
            </label>}
            {mode === 'openai' && <label className="ck-field">Workspace project
              <select value={form.project_id} onChange={(e) => set('project_id', e.target.value)}>
                <option value="">No project</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>{projectError && <small>Workspace projects could not be loaded.</small>}<small>Uses the configured OpenAI account and saves the generated campaign to the workspace.</small>
            </label>}
            {input('campaign_name', 'Campaign name')}
            {input('campaign_goal', 'Campaign objective', true)}
            {input('offer', 'Offer', true)}
            {input('audience', 'Audience')}
            <label className="ck-field">Tone<select value={form.tone} onChange={(e) => set('tone', e.target.value)}>
              {tones.map((t) => <option key={t}>{t}</option>)}
              {form.tone && !tones.includes(form.tone) && <option>{form.tone}</option>}
            </select></label>
            {input('cta', 'Call to action')}
            {input('launch_date', 'Launch date', false, 'date')}
            <fieldset className="ck-channels"><legend>Channels</legend>
              {Object.entries(channels).map(([key, label]) => <label key={key}>
                <input type="checkbox" checked={form.platforms.includes(key)} onChange={() => toggle(key)} />{label}
              </label>)}
            </fieldset>
            <ForgeButton variant="gold" loading={working} disabled={Boolean(editing)} icon={Megaphone}>
              {working ? 'Preparing kit…' : 'Generate campaign kit'}
            </ForgeButton>
          </form>
        </ForgeCard>
        <input type="file" ref={fileInput} accept=".json,application/json" onChange={loadFile} hidden />
        <button type="button" className="ck-action ck-open" disabled={working || Boolean(editing)} onClick={() => fileInput.current?.click()}>Open a saved kit</button>
      </div>
      <div>
        {error && <p role="alert" className="ck-error">{error}</p>}
        {notice && <p role="status" className="ck-notice">{notice}</p>}
        {result ? <ForgeCard title={result.draft.brief.campaign_name}>
          <p className="ck-meta">{result.imported ? 'Opened from file' : methods[result.draft.method]}
            {result.saved ? ` · ${result.saved.count} workspace assets` : ' · Draft on this device'}
            {result.edited && ' · Edited'}</p>
          <div className="ck-actions">
            <ForgeButton icon={Download} variant="ghost" size="sm" disabled={Boolean(editing)} onClick={() => exportDraft(false)}>Export Markdown</ForgeButton>
            <ForgeButton icon={Download} variant="ghost" size="sm" disabled={Boolean(editing)} onClick={() => exportDraft(true)}>Save editable kit</ForgeButton>
            {result.saved && !result.edited && <ForgeButton icon={ShieldCheck} variant="ghost" size="sm" onClick={runAudit} loading={auditLoading}>Brand audit</ForgeButton>}
          </div>
          {sections(result.draft.kit).map((section) => <section key={section.key} className="ck-section" aria-label={section.title}>
            <header><h3>{section.title}</h3><div className="ck-actions">
              <button type="button" className="ck-action" disabled={Boolean(editing) || working} onClick={() => setEditing({ key: section.key, text: section.text })}>Edit</button>
              <button type="button" className="ck-action" onClick={() => copy(section)}><Copy size={12} /> Copy</button>
            </div></header>
            {editing?.key === section.key ? <div className="ck-form">
              <textarea aria-label={'Edit ' + section.title} value={editing.text} rows={4} onChange={(e) => setEditing({ ...editing, text: e.target.value })} />
              <div className="ck-actions"><button type="button" className="ck-action" onClick={applyEdit}>Apply edit</button>
                <button type="button" className="ck-action" onClick={() => setEditing(null)}>Cancel</button></div>
            </div> : <p>{section.text}</p>}
          </section>)}
        </ForgeCard> : <ForgeCard title="Previous campaigns">
          {campaignError ? <p className="ck-meta">Workspace campaigns could not be loaded.</p>
            : loadingCampaigns ? <p className="ck-meta">Loading workspace campaigns…</p>
            : !campaigns.length ? <p className="ck-meta">No saved workspace campaigns.</p> : campaigns.map((c) => <div key={c.id} className="ck-section">
            <h3>{c.name}</h3><p>{[c.campaign_type, c.status, (c.channels || []).join(', ')].filter(Boolean).join(' · ')}</p>
          </div>)}
        </ForgeCard>}
      </div>
    </div>
  </ForgeLayout>;
}
