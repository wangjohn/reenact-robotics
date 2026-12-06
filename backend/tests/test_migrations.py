"""The tables in db.py and the migrations must say the same thing."""

from alembic import command
from sqlalchemy import create_engine, inspect, text

from reenact import db


def test_every_table_change_has_a_migration():
    # Fails when db.py changed without `make migration m="..."`.
    with db.engine.begin() as connection:
        command.check(db._alembic(connection))


def test_a_database_from_before_migrations_is_adopted(tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path / 'old.db'}")
    with engine.begin() as connection:  # the first tables, with no record of how they were made
        command.upgrade(db._alembic(connection), db.FIRST_MIGRATION)
        connection.execute(text("drop table alembic_version"))
        connection.execute(text("insert into scenes (name, spec, created_at) values ('kept', '{}', '2026-01-01')"))

    db.migrate(engine)

    with engine.begin() as connection:
        assert "alembic_version" in inspect(connection).get_table_names()
        assert connection.execute(text("select name from scenes")).scalar() == "kept"
        command.check(db._alembic(connection))
