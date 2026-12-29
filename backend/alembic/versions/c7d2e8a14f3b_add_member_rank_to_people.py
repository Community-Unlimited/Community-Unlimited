"""add member rank columns to people

Revision ID: c7d2e8a14f3b
Revises: a9e4c712b8f0
Create Date: 2026-12-29 10:40:00.000000
"""

from __future__ import annotations

from collections.abc import Sequence

from alembic import op
import sqlalchemy as sa


revision: str = "c7d2e8a14f3b"
down_revision: str | None = "a9e4c712b8f0"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("people", schema=None) as batch_op:
        batch_op.add_column(
            sa.Column(
                "rank",
                sa.String(length=32),
                nullable=False,
                server_default="green",
            )
        )
        batch_op.add_column(
            sa.Column("rank_updated_at", sa.DateTime(), nullable=True)
        )
        batch_op.add_column(
            sa.Column("rank_updated_by_id", sa.Integer(), nullable=True)
        )
        batch_op.create_foreign_key(
            "fk_people_rank_updated_by_id_staff_users",
            "staff_users",
            ["rank_updated_by_id"],
            ["id"],
            ondelete="SET NULL",
        )
        batch_op.create_index("ix_people_rank", ["rank"], unique=False)


def downgrade() -> None:
    with op.batch_alter_table("people", schema=None) as batch_op:
        batch_op.drop_index("ix_people_rank")
        batch_op.drop_constraint(
            "fk_people_rank_updated_by_id_staff_users", type_="foreignkey"
        )
        batch_op.drop_column("rank_updated_by_id")
        batch_op.drop_column("rank_updated_at")
        batch_op.drop_column("rank")
