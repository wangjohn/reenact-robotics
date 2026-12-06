"""add org: every scene, skill, run and session belongs to an organization"""

import sqlalchemy as sa
from alembic import op

revision = "0002"
down_revision = "0001"

TABLES = ("scenes", "skills", "simulations", "sessions")


def upgrade() -> None:
    inspector = sa.inspect(op.get_bind())
    for table in TABLES:
        # A database made between the accounts change and this migration already has the column.
        if "org" in [column["name"] for column in inspector.get_columns(table)]:
            continue
        op.add_column(table, sa.Column("org", sa.String(length=64), nullable=True))
        op.create_index(f"ix_{table}_org", table, ["org"])


def downgrade() -> None:
    for table in TABLES:
        op.drop_index(f"ix_{table}_org", table_name=table)
        op.drop_column(table, "org")
