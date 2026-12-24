"""OpenAI's chat completions API, which Gemini also speaks at its `/openai` address.

Plain HTTP on purpose: Gemini adds its own fields to tool calls (a thought signature
that must be sent back), and reading the stream ourselves keeps every field.
"""
from __future__ import annotations

import json
import uuid
from typing import AsyncIterator

import httpx

from ..config import ModelCfg, ProviderCfg
from ..usage import Tokens
from . import ProviderError


def to_openai(provider: str, system: str, messages: list[dict]) -> list[dict]:
    """Neutral messages as chat-completions messages."""
    out: list[dict] = [{"role": "system", "content": system}]
    for message in messages:
        if message["role"] == "assistant":
            raw = message.get("raw")
            if raw and raw.get("provider") == provider:
                out.append(raw["data"])
                continue
            text = "".join(b["text"] for b in message["content"] if b["type"] == "text")
            calls = [
                {
                    "id": b["id"],
                    "type": "function",
                    "function": {"name": b["name"], "arguments": json.dumps(b["input"])},
                }
                for b in message["content"]
                if b["type"] == "tool_use"
            ]
            entry: dict = {"role": "assistant", "content": text or None}
            if calls:
                entry["tool_calls"] = calls
            out.append(entry)
            continue
        # Tool results must come straight after the assistant turn that asked for them.
        for block in message["content"]:
            if block["type"] == "tool_result":
                content = block["content"]
                if block.get("is_error"):
                    content = f"Error: {content}"
                out.append({"role": "tool", "tool_call_id": block["tool_use_id"], "content": content})
        text = "\n\n".join(b["text"] for b in message["content"] if b["type"] == "text" and b["text"])
        if text:
            out.append({"role": "user", "content": text})
    return out


def to_openai_tools(tools: list[dict]) -> list[dict]:
    return [
        {
            "type": "function",
            "function": {
                "name": tool["name"],
                "description": tool["description"],
                "parameters": tool["input_schema"],
            },
        }
        for tool in tools
    ]


def _tokens(usage: dict | None) -> Tokens:
    if not usage:
        return Tokens()
    prompt = usage.get("prompt_tokens") or 0
    cached = (usage.get("prompt_tokens_details") or {}).get("cached_tokens") or 0
    return Tokens(
        input=max(0, prompt - cached),
        output=usage.get("completion_tokens") or 0,
        cache_read=cached,
    )


class Assembler:
    """Puts the stream's pieces back together into one assistant message."""

    def __init__(self) -> None:
        self.text = ""
        self.calls: list[dict] = []
        self.finish = ""
        self.usage: dict | None = None

    def feed(self, chunk: dict) -> list[dict]:
        """Take one chunk; returns the events it gives rise to."""
        events: list[dict] = []
        if chunk.get("usage"):
            self.usage = chunk["usage"]
        for choice in chunk.get("choices") or []:
            delta = choice.get("delta") or {}
            if delta.get("content"):
                self.text += delta["content"]
                events.append({"type": "text", "text": delta["content"]})
            for piece in delta.get("tool_calls") or []:
                index = piece.get("index")
                if index is None:
                    # No index (Gemini sends whole calls): a named piece starts a new call.
                    named = bool((piece.get("function") or {}).get("name"))
                    index = len(self.calls) if named or not self.calls else len(self.calls) - 1
                while len(self.calls) <= index:
                    self.calls.append({"id": "", "type": "function", "function": {"name": "", "arguments": ""}})
                call = self.calls[index]
                function = piece.get("function") or {}
                started = not call["function"]["name"] and bool(function.get("name"))
                if piece.get("id"):
                    call["id"] = piece["id"]
                if function.get("name"):
                    call["function"]["name"] = function["name"]
                if function.get("arguments"):
                    call["function"]["arguments"] += function["arguments"]
                # Anything else on the call (Gemini's `extra_content`) is kept to send back.
                for key, value in piece.items():
                    if key not in ("index", "id", "type", "function"):
                        call[key] = value
                if started:
                    if not call["id"]:
                        call["id"] = "call_" + uuid.uuid4().hex[:24]
                    events.append({"type": "tool_start", "id": call["id"], "name": call["function"]["name"]})
            if choice.get("finish_reason"):
                self.finish = choice["finish_reason"]
        return events

    def done(self, provider: str) -> dict:
        calls = [c for c in self.calls if c["function"]["name"]]
        content: list[dict] = []
        if self.text:
            content.append({"type": "text", "text": self.text})
        broken = False
        for call in calls:
            try:
                args = json.loads(call["function"]["arguments"] or "{}")
                if not isinstance(args, dict):
                    raise ValueError("not an object")
            except ValueError:
                broken = True
                args = {}
            content.append({"type": "tool_use", "id": call["id"], "name": call["function"]["name"], "input": args})

        if self.finish == "length" or (broken and not self.finish):
            stop = "max_tokens"
        elif self.finish == "content_filter":
            stop = "refusal"
        elif calls:
            stop = "tool_use"
        else:
            stop = "end"
        raw: dict = {"role": "assistant", "content": self.text or None}
        if calls:
            raw["tool_calls"] = calls
        return {
            "type": "done",
            "message": {"role": "assistant", "content": content, "raw": {"provider": provider, "data": raw}},
            "stop": stop,
            "tokens": _tokens(self.usage),
        }


class OpenAICompatProvider:
    def __init__(self, cfg: ProviderCfg, client: httpx.AsyncClient | None = None):
        self.cfg = cfg
        self.client = client or httpx.AsyncClient(timeout=httpx.Timeout(600.0, connect=15.0))

    def body(self, model: ModelCfg, system: str, tools: list[dict], messages: list[dict], max_tokens: int) -> dict:
        return {
            "model": model.id,
            "messages": to_openai(self.cfg.key, system, messages),
            "tools": to_openai_tools(tools),
            "stream": True,
            "stream_options": {"include_usage": True},
            self.cfg.max_tokens_param: max_tokens,
        }

    async def stream(
        self, model: ModelCfg, system: str, tools: list[dict], messages: list[dict], max_tokens: int
    ) -> AsyncIterator[dict]:
        assembler = Assembler()
        try:
            async with self.client.stream(
                "POST",
                f"{self.cfg.base_url}/chat/completions",
                headers={"Authorization": f"Bearer {self.cfg.api_key}"},
                json=self.body(model, system, tools, messages, max_tokens),
            ) as response:
                if response.status_code != 200:
                    detail = (await response.aread()).decode("utf-8", "replace")[:2000]
                    if response.status_code == 429:
                        raise ProviderError("Gee is busy right now. Try again in a moment.", detail, 429)
                    if response.status_code == 400:
                        raise ProviderError("The AI service did not accept that request.", detail, 400)
                    raise ProviderError(
                        "The AI service had a problem. Try again in a moment.",
                        f"{response.status_code}: {detail}",
                    )
                async for line in response.aiter_lines():
                    if not line.startswith("data:"):
                        continue
                    data = line[5:].strip()
                    if data == "[DONE]":
                        break
                    try:
                        chunk = json.loads(data)
                    except ValueError:
                        continue
                    if chunk.get("error"):
                        raise ProviderError(
                            "The AI service had a problem. Try again in a moment.", json.dumps(chunk["error"])[:2000]
                        )
                    for event in assembler.feed(chunk):
                        yield event
        except httpx.HTTPError as error:
            raise ProviderError("Could not reach the AI service. Try again in a moment.", repr(error)) from error
        yield assembler.done(self.cfg.key)
