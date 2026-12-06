import os
import tempfile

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
