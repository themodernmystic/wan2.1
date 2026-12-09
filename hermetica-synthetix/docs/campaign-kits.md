# Campaign kits

Open **Forge → Campaign Kit** at `/forge/campaign-kit`. Enter the campaign name and its internal objective, choose the channels, and add the offer, audience and call to action. The default drafts channel copy, ads, landing-page text and image prompts on your device. Email gets a subject and a body. TikTok gets a script. Choose **Edit** to revise individual sections, **Export Markdown** for a handoff, or **Save editable kit** to reopen the work later. Each download uses the brief captured when the kit was generated.

## Command line

Use Node.js 22.18 or later. Run the following in the product directory. The brief-based command works offline with Node alone.

```sh
node scripts/campaign-kit.mjs <<'JSON'
{"campaign_name":"Paper studio open day","campaign_goal":"Collect workshop enquiries","audience":"Local artists","offer":"Paper lantern workshop","platforms":["linkedin","email"],"cta":"Enquire about a place"}
JSON
```

JSON output can be opened in the campaign page. Add `--format markdown` for a document. To use an installed local text model, add `--model qwen2.5:0.5b`. Starting Ollama and choosing a local GGUF model enables the same option in the browser. The browser site must be allowed by the local Ollama server's origin settings. The local editor contacts the device's loopback interface. It records which sections it revised and retains the original draft when a response fails the copy checks. Review model-generated text before publishing. [Ollama structured outputs](https://docs.ollama.com/capabilities/structured-outputs) · [Qwen model card](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct)

## Agent access

The product's MCP server exposes `generate_campaign_kit`. Supply the required `campaign_name` and `campaign_goal` and any optional fields shown by the tool. It returns a complete editable draft as JSON. The tool runs the same local generator as the campaign page. It does not publish, spend provider credits or create workspace records. Follow the [MCP setup instructions](../tools/workflow_agent/README.md).

## Application API

An authenticated call to `generateCampaignKit` with `generation_mode: "brief"` returns the draft plus `persisted: false`, `campaign_id: null` and `assets_created: 0`. A caller that omits the mode gets a brief-based draft when the server has no provider key. Choosing **Hosted model · OpenAI** uses the configured workspace account and saves generated assets. Hosted generation requires a working provider key and can incur charges. Older callers using a configured key retain the existing hosted workflow.

After installing the product's development dependencies, run `node --test tests/campaign-kit.test.mjs tests/campaign-function.test.mjs`. The hosted integration tests supply an in-process provider fixture.
