"""A stand-in AI for trying koolGee without a key, and for the tests.

It answers from simple rules on the last message, so every part of the app can be
exercised: plain replies, each tool, and the accept / reject step.
"""
from __future__ import annotations

import asyncio
import re
import uuid
from typing import AsyncIterator

from ..config import ModelCfg, ProviderCfg
from ..usage import Tokens


def _chars(messages: list[dict]) -> int:
    total = 0
    for message in messages:
        for block in message["content"]:
            total += len(block.get("text", "")) + len(str(block.get("content", ""))) + len(str(block.get("input", "")))
    return total


def _call(name: str, **args) -> dict:
    return {"type": "tool_use", "id": "toolu_mock_" + uuid.uuid4().hex[:12], "name": name, "input": args}


def reply(messages: list[dict]) -> list[dict]:
    """The assistant content the mock gives to this conversation."""
    last = messages[-1]
    results = [b for b in last["content"] if b["type"] == "tool_result"]
    if results:
        lines = [str(r["content"]).strip().splitlines()[0][:200] if str(r["content"]).strip() else "(empty)" for r in results]
        return [{"type": "text", "text": "Here is what came back:\n\n" + "\n".join(f"- {line}" for line in lines)}]

    text = "\n".join(b["text"] for b in last["content"] if b["type"] == "text")
    question = re.sub(r"<notebook_context>.*?</notebook_context>", "", text, flags=re.S).strip()
    ask = question.lower()
    attached = re.search(r'<attached_cell number="\d+" id="([^"]+)"[^>]*>\n(.*?)\n</attached_cell>', text, re.S)
    first = re.search(r'<cell number="\d+" id="([^"]+)"', text)
    cell_id = attached.group(1) if attached else first.group(1) if first else ""

    if "new notebook" in ask or "create a notebook" in ask:
        return [
            {"type": "text", "text": "Here is a starter notebook."},
            _call(
                "create_notebook",
                path="gee-demo.ipynb",
                cells=[
                    {"cell_type": "markdown", "source": "# Gee demo\n\nA tiny notebook made by the mock helper."},
                    {"cell_type": "code", "source": "total = sum(range(10))\nprint(total)"},
                ],
                summary="A two-cell starter notebook",
            ),
        ]
    if ask.startswith("add") or "add a cell" in ask:
        return [
            {"type": "text", "text": "I'll add a cell for that."},
            _call(
                "add_cell",
                after_cell_id=cell_id,
                cell_type="code",
                source="# Added by Gee\nprint('hello from a new cell')",
                summary="A cell that prints a greeting",
            ),
        ]
    if ("delete" in ask or "remove" in ask) and cell_id:
        return [_call("delete_cell", cell_id=cell_id, summary="You asked to remove this cell")]
    if ask.startswith("run") and cell_id:
        return [_call("run_cell", cell_id=cell_id)]
    if any(word in ask for word in ("fix", "edit", "change", "rewrite", "improve")) and cell_id:
        source = ""
        if attached:
            body = re.search(r"<source>\n?(.*?)\n?</source>", attached.group(2), re.S)
            source = body.group(1) if body else ""
        lines = source.split("\n") if source else ["pass"]
        lines[-1] = lines[-1] + "  # checked by Gee"
        lines.insert(0, "# Tidied by Gee")
        return [
            {"type": "text", "text": "Here is a change to that cell."},
            _call("edit_cell", cell_id=cell_id, new_source="\n".join(lines), summary="Adds a note at the top and marks the last line"),
        ]
    if "files" in ask:
        return [_call("list_files", path="")]
    if "variables" in ask:
        return [_call("list_variables")]
    if "search" in ask:
        return [_call("search_files", query=ask.split("search", 1)[1].strip(" for") or "import")]
    if attached:
        return [
            {
                "type": "text",
                "text": f"**Mock Gee** — you asked about one cell (`{cell_id}`):\n\n> {question[:200]}\n\n"
                "With a real AI key this would be a proper explanation. Try *fix this cell*, "
                "*add a cell*, *run this cell* or *new notebook* to see the tools.",
            }
        ]
    return [
        {
            "type": "text",
            "text": f"**Mock Gee** heard: {question[:300] or '(nothing)'}\n\n"
            "Try *add a cell*, *fix this cell*, *what files are here* or *new notebook*.",
        }
    ]


class MockProvider:
    def __init__(self, cfg: ProviderCfg, delay: float = 0.02):
        self.cfg = cfg
        self.delay = delay

    async def stream(
        self, model: ModelCfg, system: str, tools: list[dict], messages: list[dict], max_tokens: int
    ) -> AsyncIterator[dict]:
        content = reply(messages)
        input_tokens = (_chars(messages) + len(system)) // 4
        yield {"type": "tokens", "tokens": Tokens(input=input_tokens)}
        written = 0
        for block in content:
            if block["type"] == "text":
                for word in re.findall(r"\S+\s*", block["text"]):
                    written += len(word)
                    yield {"type": "text", "text": word}
                    yield {"type": "tokens", "tokens": Tokens(input=input_tokens, output=max(1, written // 4))}
                    if self.delay:
                        await asyncio.sleep(self.delay)
            else:
                written += len(str(block["input"]))
                yield {"type": "tool_start", "id": block["id"], "name": block["name"]}
        yield {
            "type": "done",
            "message": {"role": "assistant", "content": content},
            "stop": "tool_use" if any(b["type"] == "tool_use" for b in content) else "end",
            "tokens": Tokens(input=input_tokens, output=max(1, written // 4)),
        }
