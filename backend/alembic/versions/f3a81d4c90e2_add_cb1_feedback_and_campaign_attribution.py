"""add CB1 feedback fields, separate opt-ins, and campaign attribution

Revision ID: f3a81d4c90e2
Revises: c4f19e82b3a7
Create Date: 2026-12-15 21:55:00.000000
"""

from __future__ import annotations

from collections.abc import Sequence

from alembic import op
import sqlalchemy as sa


revision: str = "f3a81d4c90e2"
down_revision: str | None = "c4f19e82b3a7"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("session_feedback", schema=None) as batch_op:
        batch_op.add_column(sa.Column("trainer_id", sa.Integer(), nullable=True))
        batch_op.add_column(sa.Column("session_date", sa.DateTime(), nullable=True))
        batch_op.add_column(
            sa.Column("brewing_confidence", sa.String(length=32), nullable=True)
        )
        batch_op.add_column(
            sa.Column("improvement_priority", sa.String(length=32), nullable=True)
        )
        batch_op.add_column(sa.Column("improvement_other", sa.Text(), nullable=True))
        batch_op.add_column(
            sa.Column("contact_opt_in_cb2", sa.Boolean(), nullable=True)
        )
        batch_op.add_column(
            sa.Column("contact_opt_in_community", sa.Boolean(), nullable=True)
        )
        batch_op.add_column(
            sa.Column("decision_source", sa.String(length=32), nullable=True)
        )
        batch_op.add_column(
            sa.Column("decision_source_other", sa.Text(), nullable=True)
        )
        batch_op.create_foreign_key(
            batch_op.f("fk_session_feedback_trainer_id_staff_users"),
            "staff_users",
            ["trainer_id"],
            ["id"],
            ondelete="SET NULL",
        )

    with op.batch_alter_table("people", schema=None) as batch_op:
        batch_op.add_column(
            sa.Column("first_awareness_source", sa.String(length=32), nullable=True)
        )
        batch_op.add_column(sa.Column("first_awareness_other", sa.Text(), nullable=True))
        batch_op.add_column(
            sa.Column("decision_source", sa.String(length=32), nullable=True)
        )
        batch_op.add_column(sa.Column("decision_source_other", sa.Text(), nullable=True))
        batch_op.add_column(
            sa.Column("utm_source", sa.String(length=120), nullable=True)
        )
        batch_op.add_column(
            sa.Column("utm_medium", sa.String(length=120), nullable=True)
        )
        batch_op.add_column(
            sa.Column("utm_campaign", sa.String(length=120), nullable=True)
        )
        batch_op.add_column(
            sa.Column("utm_content", sa.String(length=120), nullable=True)
        )


def downgrade() -> None:
    with op.batch_alter_table("people", schema=None) as batch_op:
        batch_op.drop_column("utm_content")
        batch_op.drop_column("utm_campaign")
        batch_op.drop_column("utm_medium")
        batch_op.drop_column("utm_source")
        batch_op.drop_column("decision_source_other")
        batch_op.drop_column("decision_source")
        batch_op.drop_column("first_awareness_other")
        batch_op.drop_column("first_awareness_source")

    with op.batch_alter_table("session_feedback", schema=None) as batch_op:
        batch_op.drop_constraint(
            batch_op.f("fk_session_feedback_trainer_id_staff_users"),
            type_="foreignkey",
        )
        batch_op.drop_column("decision_source_other")
        batch_op.drop_column("decision_source")
        batch_op.drop_column("contact_opt_in_community")
        batch_op.drop_column("contact_opt_in_cb2")
        batch_op.drop_column("improvement_other")
        batch_op.drop_column("improvement_priority")
        batch_op.drop_column("brewing_confidence")
        batch_op.drop_column("session_date")
        batch_op.drop_column("trainer_id")
