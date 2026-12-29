"""update member badges default to white (Community Cup)

Revision ID: d8e3f9b25a4c
Revises: c7d2e8a14f3b
Create Date: 2026-12-29 13:20:00.000000
"""

from __future__ import annotations

from collections.abc import Sequence

from alembic import op
import sqlalchemy as sa


revision: str = "d8e3f9b25a4c"
down_revision: str | None = "c7d2e8a14f3b"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("people", schema=None) as batch_op:
        batch_op.alter_column(
            "rank",
            existing_type=sa.String(length=32),
            nullable=False,
            server_default="white",
        )

    # Reset members that still hold the previous default ("green" with no manual update)
    # or the removed "none" value to the new default "white" (Community Cup).
    op.execute(
        "UPDATE people SET rank = 'white' "
        "WHERE rank = 'none' OR (rank = 'green' AND rank_updated_at IS NULL)"
    )


def downgrade() -> None:
    op.execute(
        "UPDATE people SET rank = 'green' "
        "WHERE rank IN ('platinum', 'purple') "
        "OR (rank = 'white' AND rank_updated_at IS NULL)"
    )

    with op.batch_alter_table("people", schema=None) as batch_op:
        batch_op.alter_column(
            "rank",
            existing_type=sa.String(length=32),
            nullable=False,
            server_default="green",
        )
