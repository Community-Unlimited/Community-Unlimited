"""add extra_responses JSON column to session_feedback for module-specific questions (CB2+)

Revision ID: e9f4a1c36b5d
Revises: d8e3f9b25a4c
Create Date: 2027-01-03 02:30:00.000000
"""

from __future__ import annotations

from collections.abc import Sequence

from alembic import op
import sqlalchemy as sa


revision: str = "e9f4a1c36b5d"
down_revision: str | None = "d8e3f9b25a4c"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("session_feedback", schema=None) as batch_op:
        batch_op.add_column(sa.Column("extra_responses", sa.JSON(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("session_feedback", schema=None) as batch_op:
        batch_op.drop_column("extra_responses")
