"""Claude, through Anthropic's SDK."""
from __future__ import annotations

from dataclasses import replace
from typing import AsyncIterator

import anthropic

from ..config import ModelCfg, ProviderCfg
from ..usage import Tokens, estimate_tokens
from . import ProviderError

# Lets the API pass a request the first model declines to another model.
FALLBACK_BETA = "server-side-fallback-2026-07-01"

_STOPS = {
    "end_turn": "end",
    "stop_sequence": "end",
    "tool_use": "tool_use",
    "max_tokens": "max_tokens",
    "refusal": "refusal",
    # Never run a tool call from these: treat the turn as finished.
    "pause_turn": "end",
    "schema_enforcement_failed": "end",
}


def own_turn(message: dict) -> list[dict] | None:
    """Claude's own copy of an assistant turn, when the message carries one that can be trusted.

    The copy comes back through the app, so it is used only when it is a list of content
    blocks whose tool calls are the very ones the checked, neutral content has.
    """
    raw = message.get("raw")
    if not raw or raw.get("provider") != "anthropic":
        return None
    blocks = raw.get("data")
    if not isinstance(blocks, list) or not blocks:
        return None
    if not all(isinstance(block, dict) and isinstance(block.get("type"), str) for block in blocks):
        return None
    theirs = sorted(str(block.get("id")) for block in blocks if block["type"] == "tool_use")
    ours = sorted(block["id"] for block in message["content"] if block["type"] == "tool_use")
    return blocks if theirs == ours else None


def to_anthropic(messages: list[dict]) -> list[dict]:
    """Neutral messages in Anthropic's shape; Claude's own turns go back exactly as it wrote them."""
    out = []
    for message in messages:
        own = own_turn(message) if message["role"] == "assistant" else None
        if own:
            out.append({"role": "assistant", "content": own})
            continue
        blocks = []
        for block in message["content"]:
            if block["type"] == "text":
                if block["text"]:
                    blocks.append({"type": "text", "text": block["text"]})
            elif block["type"] == "tool_use":
                blocks.append(
                    {"type": "tool_use", "id": block["id"], "name": block["name"], "input": block["input"]}
                )
            elif block["type"] == "tool_result":
                blocks.append(
                    {
                        "type": "tool_result",
                        "tool_use_id": block["tool_use_id"],
                        "content": block["content"],
                        "is_error": bool(block.get("is_error")),
                    }
                )
        out.append({"role": message["role"], "content": blocks or [{"type": "text", "text": "(nothing)"}]})
    return out


def _tokens(usage) -> Tokens:
    if usage is None:
        return Tokens()
    return Tokens(
        input=getattr(usage, "input_tokens", 0) or 0,
        output=getattr(usage, "output_tokens", 0) or 0,
        cache_read=getattr(usage, "cache_read_input_tokens", 0) or 0,
        cache_write=getattr(usage, "cache_creation_input_tokens", 0) or 0,
    )


def request_args(model: ModelCfg, system: str, tools: list[dict], messages: list[dict], max_tokens: int) -> dict:
    """The arguments for `client.beta.messages.stream`."""
    args: dict = {
        "model": model.id,
        "max_tokens": max_tokens,
        # The prompt and tools never change, so they are read from the cache after the first call.
        "system": [{"type": "text", "text": system, "cache_control": {"type": "ephemeral"}}],
        # Tool inputs can be whole cells: stream them as they are written.
        "tools": [{**tool, "eager_input_streaming": True} for tool in tools],
        "messages": to_anthropic(messages),
        # Also cache the conversation so far, for the next step of a tool loop.
        "cache_control": {"type": "ephemeral"},
        "thinking": {"type": "adaptive"},
    }
    if model.effort:
        args["output_config"] = {"effort": model.effort}
    if model.refusal_fallback:
        args["betas"] = [FALLBACK_BETA]
        args["fallbacks"] = "default"
    return args


class AnthropicProvider:
    def __init__(self, cfg: ProviderCfg):
        options = {"api_key": cfg.api_key}
        if cfg.base_url:
            options["base_url"] = cfg.base_url
        self.client = anthropic.AsyncAnthropic(**options)

    async def stream(
        self, model: ModelCfg, system: str, tools: list[dict], messages: list[dict], max_tokens: int
    ) -> AsyncIterator[dict]:
        try:
            async with self.client.beta.messages.stream(
                **request_args(model, system, tools, messages, max_tokens)
            ) as stream:
                # Claude reports the output count only at the end. Until then it is estimated
                # from what has been written, so a call cut short is still charged for it.
                seen = Tokens()
                written = reported = 0
                async for event in stream:
                    if event.type == "text":
                        written += len(event.text)
                        yield {"type": "text", "text": event.text}
                    elif event.type == "input_json":
                        written += len(event.partial_json)
                    elif event.type == "message_start":
                        seen = _tokens(event.message.usage)
                        yield {"type": "tokens", "tokens": seen}
                    if written - reported >= 200:
                        reported = written
                        yield {
                            "type": "tokens",
                            "tokens": replace(seen, output=max(seen.output, estimate_tokens(written))),
                        }
                    elif event.type == "content_block_start" and event.content_block.type == "tool_use":
                        yield {
                            "type": "tool_start",
                            "id": event.content_block.id,
                            "name": event.content_block.name,
                        }
                final = await stream.get_final_message()
        except ValueError as error:
            # The SDK could not read a tool call the model wrote.
            raise ProviderError("Gee's reply came out garbled. Please try again.", repr(error)) from error
        except anthropic.RateLimitError as error:
            raise ProviderError("Gee is busy right now. Try again in a moment.", str(error), 429) from error
        except anthropic.APIConnectionError as error:
            raise ProviderError("Could not reach the AI service. Try again in a moment.", str(error)) from error
        except anthropic.BadRequestError as error:
            raise ProviderError("The AI service did not accept that request.", str(error), 400) from error
        except anthropic.APIStatusError as error:
            raise ProviderError("The AI service had a problem. Try again in a moment.", str(error)) from error

        stop = _STOPS.get(final.stop_reason or "", "end")
        content = []
        for block in final.content:
            if block.type == "text":
                content.append({"type": "text", "text": block.text})
            elif block.type == "tool_use":
                content.append(
                    {
                        "type": "tool_use",
                        "id": block.id,
                        "name": block.name,
                        # Tool inputs are not checked by the API when streamed eagerly; the app checks them.
                        "input": block.input if isinstance(block.input, dict) else {},
                    }
                )
        yield {
            "type": "done",
            "message": {
                "role": "assistant",
                "content": content,
                # Everything Claude wrote, thinking blocks included, to send back unchanged.
                "raw": {
                    "provider": "anthropic",
                    "data": [block.model_dump(mode="json", exclude_none=True) for block in final.content],
                },
            },
            "stop": stop,
            # When a fallback model answered, this still prices the call at the asked-for model's rates.
            "tokens": _tokens(final.usage),
        }
