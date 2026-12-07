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


def test_a_database_that_already_has_every_table_keeps_its_rows(tmp_path):
    # What main made before migrations: all the tables at once, with no record of how. Migrations 0002 and
    # 0003 find their columns and tables already there and must leave them be.
    engine = create_engine(f"sqlite:///{tmp_path / 'whole.db'}")
    db.Base.metadata.create_all(engine)
    with engine.begin() as connection:
        connection.execute(text("insert into usage (org, model, tokens, dollars, created_at) values ('acme', 'm', '{}', 1.5, '2026-12-01')"))

    db.migrate(engine)

    with engine.begin() as connection:
        assert connection.execute(text("select org, dollars from usage")).one() == ("acme", 1.5)
        command.check(db._alembic(connection))


def test_tables_that_are_not_ours_are_left_alone(tmp_path):
    # On the server the account tables live in the same database.
    engine = create_engine(f"sqlite:///{tmp_path / 'shared.db'}")
    db.migrate(engine)
    with engine.begin() as connection:
        connection.execute(text("create table account (id integer primary key)"))
        command.check(db._alembic(connection))  # would fail if it wanted to drop `account`


def test_make_migration_writes_nothing_when_nothing_changed(capsys):
    versions = db.Path(db.__file__).parent / "migrations" / "versions"
    before = sorted(versions.glob("*.py"))
    db.new_migration("nothing changed")
    assert sorted(versions.glob("*.py")) == before
    assert "Nothing to write" in capsys.readouterr().out


def test_versions_saved_under_one_name_become_one_skill(tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path / 'named.db'}")
    with engine.begin() as connection:
        command.upgrade(db._alembic(connection), "0005")  # when a skill was known by its name
        for org, name, version in (("acme", "sort", 1), ("acme", "sort", 2), ("acme", "stack", 1), ("other", "sort", 1)):
            connection.execute(text("insert into skills (org, name, version, description, intent, program, goals, evidence, approved, created_at) "
                                    "values (:org, :name, :version, '', '', '{}', '[]', '{}', 0, '2026-12-01')"),
                               {"org": org, "name": name, "version": version})

    db.migrate(engine)

    with engine.begin() as connection:
        assert connection.execute(text("select id, root_id from skills order by id")).all() == [(1, 1), (2, 1), (3, 3), (4, 4)]
