"""One shape for all three AI services.

koolGee and this service talk in "neutral" messages, close to Anthropic's:

    {"role": "user", "content": [{"type": "text", "text": ...},
                                 {"type": "tool_result", "tool_use_id": ..., "content": ..., "is_error": bool}]}
    {"role": "assistant", "content": [{"type": "text", "text": ...},
                                      {"type": "tool_use", "id": ..., "name": ..., "input": {...}}],
     "raw": {"provider": "anthropic", "data": ...}}

`raw` is the provider's own copy of an assistant turn (thinking blocks, signatures).
The app sends it back untouched; the provider that wrote it uses it in place of the
neutral content, and any other provider ignores it.

A provider's `stream` yields events:

    {"type": "text", "text": "..."}                    a piece of the reply
    {"type": "tool_start", "id": ..., "name": ...}     the model began a tool call
    {"type": "tokens", "tokens": Tokens}               best count so far (for a call cut short)
    {"type": "done", "message": <assistant message>, "stop": ..., "tokens": Tokens}

`stop` is "end", "tool_use", "max_tokens" or "refusal".
"""
from __future__ import annotations

from typing import AsyncIterator, Protocol

from ..config import ModelCfg, ProviderCfg


class ProviderError(Exception):
    """The AI service failed. `message` is safe to show; `detail` is for the log."""

    def __init__(self, message: str, detail: str = "", status: int = 502):
        super().__init__(detail or message)
        self.message = message
        self.detail = detail
        self.status = status


class Provider(Protocol):
    def stream(
        self, model: ModelCfg, system: str, tools: list[dict], messages: list[dict], max_tokens: int
    ) -> AsyncIterator[dict]: ...


def build(cfg: ProviderCfg) -> Provider:
    if cfg.kind == "anthropic":
        from .anthropic_provider import AnthropicProvider

        return AnthropicProvider(cfg)
    if cfg.kind == "openai":
        from .openai_compat import OpenAICompatProvider

        return OpenAICompatProvider(cfg)
    from .mock import MockProvider

    return MockProvider(cfg)
