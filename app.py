"""Web front end for the multi-agent support desk.

Run it with launcher.bat, or: python app.py
"""
import json
import logging
import os
import time
from collections.abc import Iterator

import groq
import uvicorn
from fastapi import FastAPI, Request
from fastapi.responses import HTMLResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from markdown_it import MarkdownIt
from pydantic import BaseModel, Field, field_validator

from agents import MODEL_NAME
from graph import SupportState, run_support_system, support_graph

HERE = os.path.dirname(os.path.abspath(__file__))
HOST = "127.0.0.1"
PORT = 38280
APP_ID = "support-desk"  # launcher.bat looks for this in /api/health

log = logging.getLogger("uvicorn.error")

app = FastAPI(title="Support Desk")
app.mount("/static", StaticFiles(directory=os.path.join(HERE, "static")), name="static")
templates = Jinja2Templates(directory=os.path.join(HERE, "templates"))

# The models answer in markdown. html=False escapes any raw HTML they write.
markdown = MarkdownIt("commonmark", {"html": False, "breaks": True}).enable("table").disable("image")


class Ask(BaseModel):
    question: str = Field(max_length=2000)

    @field_validator("question")
    @classmethod
    def not_blank(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Type a question first.")
        return value


def explain_error(error: Exception) -> str:
    """Turn a failed model call into something the person can act on."""
    if isinstance(error, groq.AuthenticationError):
        return "Groq rejected the API key. Check GROQ_API_KEY in .env, then restart the app."
    if isinstance(error, groq.RateLimitError):
        return "Groq's rate limit was reached. Wait a minute, then ask again."
    if isinstance(error, groq.APIConnectionError):
        return "Couldn't reach Groq. Check your internet connection, then ask again."
    if not os.getenv("GROQ_API_KEY"):
        return "No Groq API key found. Add GROQ_API_KEY=... to .env, then restart the app."
    return f"The run stopped with {type(error).__name__}. The server window has the full error."


def run_events(question: str) -> Iterator[str]:
    """Run the graph and yield one JSON line each time a node starts or finishes."""

    def line(**event) -> str:
        return json.dumps(event) + "\n"

    state: SupportState = {
        "question": question,
        "route": "",
        "draft": "",
        "final_answer": "",
        "blocked": False,
        "trace": [],
    }
    run_started = time.perf_counter()
    node_started: dict[str, float] = {}

    try:
        for task in support_graph.stream(state, stream_mode="tasks"):
            node = task["name"]
            if "input" in task:  # LangGraph sends "input" on start, "result" on finish
                node_started[node] = time.perf_counter()
                yield line(type="start", node=node)
                continue

            if task.get("error"):
                continue  # the exception itself is raised by the next loop step
            state.update(task["result"])
            yield line(
                type="finish",
                node=node,
                seconds=round(time.perf_counter() - node_started[node], 3),
                note=state["trace"][-1],
                route=state["route"],
                blocked=state["blocked"],
            )

        yield line(
            type="done",
            route="blocked" if state["blocked"] else state["route"],
            draft_html=markdown.render(state["draft"]),
            answer=state["final_answer"],
            answer_html=markdown.render(state["final_answer"]),
            seconds=round(time.perf_counter() - run_started, 3),
        )
    except Exception as error:
        log.exception("Support run failed")
        yield line(type="error", message=explain_error(error))


@app.get("/", response_class=HTMLResponse)
def home(request: Request):
    return templates.TemplateResponse(
        request,
        "index.html",
        {"model": MODEL_NAME, "has_key": bool(os.getenv("GROQ_API_KEY"))},
    )


@app.get("/api/health")
def health():
    return {"app": APP_ID, "model": MODEL_NAME, "has_key": bool(os.getenv("GROQ_API_KEY"))}


@app.post("/api/ask")
def ask(body: Ask):
    """Plain JSON version: one request, one finished answer. Try it at /docs."""
    return run_support_system(body.question)


@app.post("/api/ask/stream")
def ask_stream(body: Ask):
    """What the page uses: one JSON line per step, as the graph runs."""
    return StreamingResponse(run_events(body.question), media_type="application/x-ndjson")


if __name__ == "__main__":
    uvicorn.run(app, host=HOST, port=PORT)
