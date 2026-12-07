import os
import tempfile
from types import SimpleNamespace

# Each test run gets its own empty database and data folder.
os.environ["REENACT_DATA_DIR"] = tempfile.mkdtemp(prefix="reenact-test-")
os.environ.pop("DATABASE_URL", None)
os.environ["AUTH_DISABLED"] = "1"  # one test turns the sign-in check back on

import pytest
from fastapi.testclient import TestClient
from pydantic import BaseModel


@pytest.fixture(scope="session")
def client():
    from reenact.api import app

    with TestClient(app) as c:
        yield c


class Block(BaseModel):
    """One block of a scripted reply from Claude."""

    type: str
    text: str = ""
    thinking: str = ""
    id: str = ""
    name: str = ""
    input: dict = {}


class Tokens(BaseModel):
    input_tokens: int = 0
    output_tokens: int = 0


class Reply(BaseModel):
    content: list[Block]
    stop_reason: str = "tool_use"
    model: str = "scripted"
    usage: Tokens = Tokens()


@pytest.fixture
def claude(monkeypatch):
    """Scripts Claude. Call it with the replies (or exceptions) to give in order; it returns the messages Claude was sent."""
    from reenact.agent import loop

    monkeypatch.setattr(loop, "POLL", 0.01)

    def install(*script):
        seen, replies = [], iter(script)

        def create(**request):
            seen.append(request["messages"][-1])
            reply = next(replies)
            if isinstance(reply, Exception):
                raise reply
            return reply(request) if callable(reply) else reply

        monkeypatch.setattr(loop, "client", lambda: SimpleNamespace(beta=SimpleNamespace(messages=SimpleNamespace(create=create))))
        return seen

    return install
