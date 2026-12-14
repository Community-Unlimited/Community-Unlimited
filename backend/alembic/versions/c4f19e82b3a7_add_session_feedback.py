"""add session_feedback table for post-session feedback and priority queue

Revision ID: c4f19e82b3a7
Revises: 6a9ea14869c5
Create Date: 2026-12-13 17:00:00.000000
"""

from __future__ import annotations

from collections.abc import Sequence

from alembic import op
import sqlalchemy as sa


revision: str = "c4f19e82b3a7"
down_revision: str | None = "6a9ea14869c5"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "session_feedback",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("person_id", sa.Integer(), nullable=False),
        sa.Column("event_id", sa.Integer(), nullable=True),
        sa.Column("module_code", sa.String(length=16), nullable=False),
        sa.Column("next_module_code", sa.String(length=16), nullable=True),
        sa.Column("session_enjoyment", sa.String(length=32), nullable=False),
        sa.Column("wants_more_kopi", sa.String(length=16), nullable=False),
        sa.Column("wants_to_volunteer", sa.String(length=16), nullable=False),
        sa.Column(
            "keen_to_be_contacted",
            sa.Boolean(),
            server_default=sa.false(),
            nullable=False,
        ),
        sa.Column("comments", sa.Text(), nullable=True),
        sa.Column("submitted_at", sa.DateTime(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["event_id"],
            ["scheduled_events.id"],
            name=op.f("fk_session_feedback_event_id_scheduled_events"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["person_id"],
            ["people.id"],
            name=op.f("fk_session_feedback_person_id_people"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_session_feedback")),
        sa.UniqueConstraint(
            "person_id",
            "module_code",
            name=op.f("uq_session_feedback_person_id"),
        ),
    )
    with op.batch_alter_table("session_feedback", schema=None) as batch_op:
        batch_op.create_index(
            op.f("ix_session_feedback_person_id"),
            ["person_id"],
            unique=False,
        )
        batch_op.create_index(
            "ix_session_feedback_module_keen",
            ["module_code", "keen_to_be_contacted", "submitted_at"],
            unique=False,
        )


def downgrade() -> None:
    with op.batch_alter_table("session_feedback", schema=None) as batch_op:
        batch_op.drop_index("ix_session_feedback_module_keen")
        batch_op.drop_index(op.f("ix_session_feedback_person_id"))
    op.drop_table("session_feedback")
