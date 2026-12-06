"""add session pickup: what a teaching session needs for another server to carry it on after a restart"""

import sqlalchemy as sa
from alembic import op

revision = "0004"
down_revision = "0003"


def upgrade() -> None:
    # A database made from the tables as they are now already has the columns.
    if "worker" in [column["name"] for column in sa.inspect(op.get_bind()).get_columns("sessions")]:
        return
    # Sessions in progress from before this were saved without their pictures, so they cannot be carried on.
    op.execute("UPDATE sessions SET status = 'error' WHERE status = 'working'")
    with op.batch_alter_table("sessions") as batch_op:
        batch_op.add_column(sa.Column("question", sa.JSON(), nullable=True))
        batch_op.add_column(sa.Column("inbox", sa.JSON(), nullable=False, server_default="{}"))
        batch_op.add_column(sa.Column("state", sa.JSON(), nullable=False, server_default="{}"))
        batch_op.add_column(sa.Column("worker", sa.String(length=32), nullable=True))
        batch_op.add_column(sa.Column("heartbeat_at", sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("sessions") as batch_op:
        for column in ("heartbeat_at", "worker", "state", "inbox", "question"):
            batch_op.drop_column(column)
