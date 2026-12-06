"""add usage and budgets: what each call to Claude cost, and an organization's own limit"""

import sqlalchemy as sa
from alembic import op

revision = "0003"
down_revision = "0002"


def upgrade() -> None:
    # A database made between the spend limits and this migration already has both tables.
    if "usage" in sa.inspect(op.get_bind()).get_table_names():
        return
    op.create_table(
        "budgets",
        sa.Column("org", sa.String(length=64), nullable=False),
        sa.Column("dollars", sa.Float(), nullable=False),
        sa.PrimaryKeyConstraint("org"),
    )
    op.create_table(
        "usage",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("org", sa.String(length=64), nullable=True),
        sa.Column("model", sa.String(length=100), nullable=False),
        sa.Column("tokens", sa.JSON(), nullable=False),
        sa.Column("dollars", sa.Float(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_usage_created_at", "usage", ["created_at"])
    op.create_index("ix_usage_org", "usage", ["org"])


def downgrade() -> None:
    op.drop_table("usage")
    op.drop_table("budgets")
