"""add errors: the requests the backend answered with a 5xx (monitor.py)"""

import sqlalchemy as sa
from alembic import op

revision = "0008"
down_revision = "0007"


def upgrade() -> None:
    # A database made from the tables as they are now already has it.
    if sa.inspect(op.get_bind()).has_table("errors"):
        return
    op.create_table(
        "errors",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("org", sa.String(length=64), nullable=True),
        sa.Column("method", sa.String(length=10), nullable=False),
        sa.Column("path", sa.Text(), nullable=False),
        sa.Column("status", sa.Integer(), nullable=False),
        sa.Column("kind", sa.String(length=100), nullable=False),
        sa.Column("detail", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_errors_created_at", "errors", ["created_at"])
    op.create_index("ix_errors_org", "errors", ["org"])


def downgrade() -> None:
    op.drop_table("errors")
