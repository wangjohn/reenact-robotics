"""Storage. SQLite by default; set DATABASE_URL for Postgres.

After changing a table here, run `make migration m="what changed"` and commit the file it writes.

Scenes, skill versions, simulation runs (with their recordings) and teaching
sessions are all saved, so a run can be replayed or re-run later. So is what each call to Claude cost.
"""

from __future__ import annotations

import os
import threading
from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from datetime import UTC, datetime
from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import (
    JSON,
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    LargeBinary,
    String,
    Text,
    create_engine,
    event,
    inspect,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, sessionmaker

DATA_DIR = Path(os.environ.get("REENACT_DATA_DIR", Path(__file__).resolve().parents[1] / "data"))


def _now() -> datetime:
    return datetime.now(UTC)


class Base(DeclarativeBase):
    pass


# The organization the current request (or teaching thread) is working for. Every scene, skill, run and
# session belongs to one organization, and nothing is shared between them. None only when AUTH_DISABLED=1.
current_org: ContextVar[str | None] = ContextVar("current_org", default=None)
current_user: ContextVar[str | None] = ContextVar("current_user", default=None)  # the signed-in member's user id


def _org() -> Mapped[str | None]:
    """The owning organization: filled in from current_org when a row is saved."""
    return mapped_column(String(64), nullable=True, index=True, default=current_org.get)


class Scene(Base):
    """The things on a table. A shuffled scene is a new row."""

    __tablename__ = "scenes"
    id: Mapped[int] = mapped_column(primary_key=True)
    org: Mapped[str | None] = _org()
    name: Mapped[str] = mapped_column(String(200))
    spec: Mapped[dict] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)


class Skill(Base):
    """One row per version of a skill. Editing a skill adds a row; it never changes one.
    A skill is known by root_id, the id of its first version. The name is only for people: two skills may share one."""

    __tablename__ = "skills"
    id: Mapped[int] = mapped_column(primary_key=True)
    org: Mapped[str | None] = _org()
    root_id: Mapped[int | None] = mapped_column(Integer, index=True)  # the first version's id, shared by every version
    name: Mapped[str] = mapped_column(String(200))
    version: Mapped[int] = mapped_column(Integer)
    description: Mapped[str] = mapped_column(Text)
    intent: Mapped[str] = mapped_column(Text)
    program: Mapped[dict] = mapped_column(JSON)
    goals: Mapped[list] = mapped_column(JSON)
    scene_id: Mapped[int | None] = mapped_column(ForeignKey("scenes.id"), nullable=True)  # the scene it was written for
    evidence: Mapped[dict] = mapped_column(JSON, default=dict)
    approved: Mapped[bool] = mapped_column(Boolean, default=False)
    approved_by: Mapped[str | None] = mapped_column(String(64), nullable=True)  # the user id of who approved it
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    session_id: Mapped[int | None] = mapped_column(ForeignKey("sessions.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)


class Simulation(Base):
    """One run of a skill on a scene: its inputs, event log, result and recording."""

    __tablename__ = "simulations"
    id: Mapped[int] = mapped_column(primary_key=True)
    org: Mapped[str | None] = _org()
    skill_id: Mapped[int] = mapped_column(ForeignKey("skills.id"), index=True)
    scene_id: Mapped[int] = mapped_column(ForeignKey("scenes.id"))
    kind: Mapped[str] = mapped_column(String(20), default="run")  # run | verification
    initial_state: Mapped[dict] = mapped_column(JSON)  # World.snapshot() before the run
    options: Mapped[dict] = mapped_column(JSON)  # seed, policy_noise, checks_enabled
    status: Mapped[str] = mapped_column(String(20), default="running")
    result: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    events: Mapped[list] = mapped_column(JSON, default=list)
    final_state: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    fps: Mapped[float] = mapped_column(Float, default=30)
    n_frames: Mapped[int] = mapped_column(Integer, default=0)
    n_bodies: Mapped[int] = mapped_column(Integer, default=0)
    frames: Mapped[bytes | None] = mapped_column(LargeBinary, nullable=True)  # zlib float32 [frames, bodies, 7]
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)


class Session(Base):
    """A teaching session: what the teacher gave and the agent's work on it."""

    __tablename__ = "sessions"
    id: Mapped[int] = mapped_column(primary_key=True)
    org: Mapped[str | None] = _org()
    prompt: Mapped[str] = mapped_column(Text, default="")
    correction: Mapped[str | None] = mapped_column(Text, nullable=True)
    video_path: Mapped[str | None] = mapped_column(Text, nullable=True)
    video_name: Mapped[str | None] = mapped_column(Text, nullable=True)
    protocol: Mapped[str | None] = mapped_column(Text, nullable=True)
    scene_id: Mapped[int | None] = mapped_column(ForeignKey("scenes.id"), nullable=True)  # given, or built by Claude
    base_skill_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    skill_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    status: Mapped[str] = mapped_column(String(20), default="working")  # working | ready | failed (no passing test run) | stopped | declined | error
    log: Mapped[list] = mapped_column(JSON, default=list)
    keyframes: Mapped[list] = mapped_column(JSON, default=list)  # times in seconds
    transcript: Mapped[list] = mapped_column(JSON, default=list)  # messages; each picture is a file in the session's folder
    # The rest is what lets another server carry a session on after a restart. See agent/loop.py.
    question: Mapped[dict | None] = mapped_column(JSON, nullable=True)  # the open question: question, suggestions, asked_at, assumed
    inbox: Mapped[dict] = mapped_column(JSON, default=dict, server_default="{}")  # from the teacher, until Claude has read it: answer, notes, stop
    state: Mapped[dict] = mapped_column(JSON, default=dict, server_default="{}")  # what the loop knew at its last finished step
    worker: Mapped[str | None] = mapped_column(String(32), nullable=True)  # the server running it
    heartbeat_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)  # when that server last said so
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)


class Usage(Base):
    """One reply from Claude: what it cost and who it was for. See spend.py."""

    __tablename__ = "usage"
    id: Mapped[int] = mapped_column(primary_key=True)
    org: Mapped[str | None] = _org()
    model: Mapped[str] = mapped_column(String(100))
    tokens: Mapped[dict] = mapped_column(JSON)
    dollars: Mapped[float] = mapped_column(Float)
    session_id: Mapped[int | None] = mapped_column(index=True)  # the teaching session it was for, if any
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, index=True)


class Budget(Base):
    """An organization whose monthly limit is not the usual one."""

    __tablename__ = "budgets"
    org: Mapped[str] = mapped_column(String(64), primary_key=True)
    dollars: Mapped[float] = mapped_column(Float)


class Error(Base):
    """A request the backend answered with a 5xx. See monitor.py."""

    __tablename__ = "errors"
    id: Mapped[int] = mapped_column(primary_key=True)
    org: Mapped[str | None] = _org()
    method: Mapped[str] = mapped_column(String(10))
    path: Mapped[str] = mapped_column(Text)
    status: Mapped[int] = mapped_column(Integer)
    kind: Mapped[str] = mapped_column(String(100), default="")  # the exception's class, when a route raised
    detail: Mapped[str] = mapped_column(Text, default="")  # its traceback
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, index=True)


def make_engine(url: str | None = None):
    url = url or os.environ.get("DATABASE_URL")
    if not url:
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        url = f"sqlite:///{DATA_DIR / 'reenact.db'}"
    engine = create_engine(url, connect_args={"check_same_thread": False} if url.startswith("sqlite") else {})
    if url.startswith("sqlite"):  # check foreign keys as Postgres does, so tests catch a delete in the wrong order
        event.listen(engine, "connect", lambda connection, _: connection.execute("PRAGMA foreign_keys=ON"))
    migrate(engine)
    return engine


FIRST_MIGRATION = "0001"


def _alembic(connection) -> Config:
    config = Config()
    config.set_main_option("script_location", str(Path(__file__).parent / "migrations"))
    config.attributes["connection"] = connection
    return config


def migrate(engine) -> None:
    """Bring the tables up to date by running the migrations in reenact/migrations that have not run yet.

    This runs every time the backend starts, so a deploy needs no separate step.
    """
    with engine.begin() as connection:
        tables = inspect(connection).get_table_names()
        if "skills" in tables and "alembic_version" not in tables:
            # A database from before migrations existed already has the first migration's tables.
            command.stamp(_alembic(connection), FIRST_MIGRATION)
        command.upgrade(_alembic(connection), "head")


def new_migration(message: str) -> None:
    """Write a migration for whatever changed in the tables above. `make migration m="..."` calls this."""

    def skip_when_nothing_changed(_context, _revision, directives) -> None:
        if directives[0].upgrade_ops.is_empty():
            directives.clear()
            print("The tables match the migrations. Nothing to write.")

    versions = Path(__file__).parent / "migrations" / "versions"
    number = f"{len(list(versions.glob('*.py'))) + 1:04d}"  # 0003 comes after 0002
    with engine.begin() as connection:
        command.revision(_alembic(connection), message, autogenerate=True, rev_id=number,
                         process_revision_directives=skip_when_nothing_changed)


engine = make_engine()
SessionLocal = sessionmaker(engine, expire_on_commit=False)
_one_at_a_time = threading.Lock()  # SQLite has no row locks, so this stands in for one


@contextmanager
def locked(session_id: int) -> Iterator[Session]:
    """A teaching session's row, held so the teacher's requests and the server running the session
    cannot overwrite each other. Changes are saved on the way out."""
    with _one_at_a_time, SessionLocal() as s:
        yield s.get(Session, session_id, with_for_update=True)
        s.commit()
