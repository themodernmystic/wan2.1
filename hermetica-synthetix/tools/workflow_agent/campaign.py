"""Campaign drafting tool for this product's MCP server."""
import asyncio
import json
from pathlib import Path
from typing import Literal, Optional

from mcp.types import ToolAnnotations


def register_tools(server):
    script = Path(__file__).resolve().parents[2] / "scripts" / "campaign-kit.mjs"

    @server.tool(annotations=ToolAnnotations(
        readOnlyHint=True, destructiveHint=False, idempotentHint=True, openWorldHint=False
    ))
    async def generate_campaign_kit(
        campaign_name: str,
        campaign_goal: str,
        platforms: Optional[list[Literal["facebook", "instagram", "twitter", "linkedin", "tiktok", "email", "press"]]] = None,
        offer: str = "",
        audience: str = "",
        cta: str = "",
        tone: str = "",
        launch_date: str = "",
    ) -> dict:
        """Generate an editable campaign kit from a brief locally. No API key, publishing or account is required."""
        brief = {
            "campaign_name": campaign_name, "campaign_goal": campaign_goal,
            "offer": offer, "audience": audience, "cta": cta,
            "tone": tone, "launch_date": launch_date,
        }
        if platforms is not None:
            brief["platforms"] = platforms
        content = json.dumps(brief, ensure_ascii=False).encode()
        if len(content) > 65536:
            raise ValueError("The campaign brief exceeds 64 KiB.")
        try:
            child = await asyncio.create_subprocess_exec(
                "node", str(script), stdin=asyncio.subprocess.PIPE,
                stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
            )
        except FileNotFoundError as error:
            raise ValueError("Install Node.js 22.18 or newer to generate a campaign kit.") from error
        try:
            stdout, stderr = await asyncio.wait_for(child.communicate(content), 20)
        finally:
            if child.returncode is None:
                child.kill()
                await child.wait()
        if child.returncode:
            raise ValueError(stderr.decode(errors="replace").strip() or "Campaign generation failed.")
        return json.loads(stdout)
