"""add approver: who approved a skill version (a user id) and when"""

import sqlalchemy as sa
from alembic import op

revision = "0007"
down_revision = "0006"


def upgrade() -> None:
    # A database made from the tables as they are now already has the columns.
    if "approved_by" in [column["name"] for column in sa.inspect(op.get_bind()).get_columns("skills")]:
        return
    with op.batch_alter_table("skills") as batch_op:
        batch_op.add_column(sa.Column("approved_by", sa.String(length=64), nullable=True))
        batch_op.add_column(sa.Column("approved_at", sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("skills") as batch_op:
        batch_op.drop_column("approved_at")
        batch_op.drop_column("approved_by")
