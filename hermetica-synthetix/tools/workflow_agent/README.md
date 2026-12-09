# wan2.1 workflow agent

Use these workflows from the command line or an MCP client.

- **Review a video production brief** (`video-brief`). Validate a named video and its creative prompt before starting the fork's separate generation workflow.
- **Review a creative campaign brief** (`campaign-inputs`). Check the name, goal, audience and platform choices for the fork's creative campaign workflow.

From the repository root, run the following with [uv](https://docs.astral.sh/uv/). The first run installs the pinned open-source package. Subsequent runs can use `uv run --offline`.

```sh
uv run hermetica-synthetix/tools/workflow_agent/run.py verify
uv run hermetica-synthetix/tools/workflow_agent/run.py inspect video-brief
uv run hermetica-synthetix/tools/workflow_agent/run.py example video-brief | uv run hermetica-synthetix/tools/workflow_agent/run.py agent "Review a video production brief" --record -
```

Pass `--record filename.json` to review your own draft. A schema error returns exit code 1. Evidence prompts identify information to check even when a record matches the schema. The checked-in contracts describe the supported draft inputs or QA worksheets. Each workflow cites the implementation it refers to.

To route requests with Ollama, add `--model <installed-gguf-model>`. To use MCP stdio, configure your client to launch `uv` with three arguments: `run`, the absolute path to `hermetica-synthetix/tools/workflow_agent/run.py`, and `serve`. The tools discover workflows, inspect their fields and review a proposed record. They run locally without an application account or provider key.

Optional semantic search uses the local CPU and a pinned Apache-2.0 MiniLM model. The one-time model download is approximately 91 MB and is shared between projects.

```sh
uv run hermetica-synthetix/tools/workflow_agent/run.py fetch-model
uv run --python 3.12 --with numpy==2.5.5 --with onnxruntime==1.32.0 --with tokenizers==0.23.3 hermetica-synthetix/tools/workflow_agent/run.py find --semantic "Review a video production brief"
```

The `generate_campaign_kit` tool turns a campaign brief into editable copy for the selected channels. Install Node.js 22.18 or later alongside uv to use this tool. [Campaign kit examples and exports](../../docs/campaign-kits.md)
