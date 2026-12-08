"""identify skills by id: every version of a skill shares root_id, its first version's id, instead of its name"""

import sqlalchemy as sa
from alembic import op

revision = "0006"
down_revision = "0005"


def upgrade() -> None:
    # A database made from the tables as they are now already has the column.
    if "root_id" in [column["name"] for column in sa.inspect(op.get_bind()).get_columns("skills")]:
        return
    with op.batch_alter_table("skills") as batch_op:
        batch_op.drop_index("ix_skills_name")
        batch_op.add_column(sa.Column("root_id", sa.Integer(), nullable=True))
        batch_op.create_index(batch_op.f("ix_skills_root_id"), ["root_id"], unique=False)
    # Until now a skill was known by its name in its organization, so those versions become one skill.
    op.execute("""
        update skills set root_id = (
            select min(earliest.id) from skills earliest
            where earliest.name = skills.name and (earliest.org = skills.org or (earliest.org is null and skills.org is null))
        )
    """)


def downgrade() -> None:
    with op.batch_alter_table("skills") as batch_op:
        batch_op.drop_index(batch_op.f("ix_skills_root_id"))
        batch_op.drop_column("root_id")
        batch_op.create_index("ix_skills_name", ["name"], unique=False)
