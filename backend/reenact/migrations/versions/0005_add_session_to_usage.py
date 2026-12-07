"""add session to usage: which teaching session each call to Claude was for, so a session's cost can be read"""

import sqlalchemy as sa
from alembic import op

revision = "0005"
down_revision = "0004"


def upgrade() -> None:
    # A database made from the tables as they are now already has the column.
    if "session_id" in [column["name"] for column in sa.inspect(op.get_bind()).get_columns("usage")]:
        return
    with op.batch_alter_table("usage") as batch_op:
        batch_op.add_column(sa.Column("session_id", sa.Integer(), nullable=True))
        batch_op.create_index(batch_op.f("ix_usage_session_id"), ["session_id"], unique=False)


def downgrade() -> None:
    with op.batch_alter_table("usage") as batch_op:
        batch_op.drop_index(batch_op.f("ix_usage_session_id"))
        batch_op.drop_column("session_id")
