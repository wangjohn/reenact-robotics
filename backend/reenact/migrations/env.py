"""Alembic runs this file to reach the database. db.migrate and db.new_migration hand it an open connection."""

from alembic import context

from reenact import db

context.configure(
    connection=context.config.attributes["connection"],
    target_metadata=db.Base.metadata,
    render_as_batch=True,  # SQLite cannot alter a column in place; this rebuilds the table instead
)
with context.begin_transaction():
    context.run_migrations()
