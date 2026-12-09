import { parseArgs } from 'node:util';
import { composeCampaign, markdown, refineWithOllama, serializeDraft } from '../web/src/lib/campaignWorkspace.ts';

try {
  const { values } = parseArgs({ options: {
    format: { type: 'string', default: 'json' },
    model: { type: 'string' },
    help: { type: 'boolean' },
  } });
  if (values.help) {
    console.log('Read a campaign brief as JSON on stdin. Options: --format json|markdown, --model INSTALLED_OLLAMA_MODEL');
  } else {
    if (!['json', 'markdown'].includes(values.format)) throw new Error('Choose json or markdown for the output format.');
    const chunks = [];
    let bytes = 0;
    for await (const chunk of process.stdin) {
      bytes += chunk.length;
      if (bytes > 65536) throw new Error('The campaign brief exceeds 64 KiB.');
      chunks.push(chunk);
    }
    let draft = composeCampaign(JSON.parse(Buffer.concat(chunks).toString('utf8')));
    if (values.model !== undefined) {
      try {
        const result = await refineWithOllama(draft, values.model);
        draft = result.draft;
        for (const warning of result.warnings) console.error(warning);
      } catch (error) {
        console.error('Local model unavailable. Returning the brief-based draft. ' + error.message);
      }
    }
    process.stdout.write(values.format === 'json' ? serializeDraft(draft) + '\n' : markdown(draft));
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
