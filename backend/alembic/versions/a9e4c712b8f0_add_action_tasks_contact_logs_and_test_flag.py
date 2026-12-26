"""add action_tasks, contact_logs, and person is_test flag

Revision ID: a9e4c712b8f0
Revises: f3a81d4c90e2
Create Date: 2026-12-22 15:10:00.000000
"""

from __future__ import annotations

from collections.abc import Sequence

from alembic import op
import sqlalchemy as sa


revision: str = "a9e4c712b8f0"
down_revision: str | None = "f3a81d4c90e2"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("people", schema=None) as batch_op:
        batch_op.add_column(
            sa.Column(
                "is_test",
                sa.Boolean(),
                nullable=False,
                server_default=sa.false(),
            )
        )

    op.create_table(
        "action_tasks",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("workspace", sa.String(length=32), nullable=False, server_default="kopinity"),
        sa.Column("task_type", sa.String(length=64), nullable=False, server_default="general"),
        sa.Column("source_type", sa.String(length=64), nullable=True),
        sa.Column("source_id", sa.String(length=64), nullable=True),
        sa.Column("source_key", sa.String(length=160), nullable=True),
        sa.Column("active_dedupe_key", sa.String(length=160), nullable=True),
        sa.Column("title", sa.String(length=240), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("priority", sa.String(length=32), nullable=False, server_default="normal"),
        sa.Column("status", sa.String(length=32), nullable=False, server_default="open"),
        sa.Column("owner_id", sa.Integer(), nullable=True),
        sa.Column("person_id", sa.Integer(), nullable=True),
        sa.Column("event_id", sa.Integer(), nullable=True),
        sa.Column("due_at", sa.DateTime(), nullable=True),
        sa.Column("resolution_note", sa.Text(), nullable=True),
        sa.Column("last_action_by_id", sa.Integer(), nullable=True),
        sa.Column("last_action_at", sa.DateTime(), nullable=True),
        sa.Column("version", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["owner_id"],
            ["staff_users.id"],
            name=op.f("fk_action_tasks_owner_id_staff_users"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["person_id"],
            ["people.id"],
            name=op.f("fk_action_tasks_person_id_people"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["event_id"],
            ["scheduled_events.id"],
            name=op.f("fk_action_tasks_event_id_scheduled_events"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["last_action_by_id"],
            ["staff_users.id"],
            name=op.f("fk_action_tasks_last_action_by_id_staff_users"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_action_tasks")),
        sa.UniqueConstraint(
            "active_dedupe_key", name=op.f("uq_action_tasks_active_dedupe_key")
        ),
    )
    op.create_index(
        "ix_action_tasks_workspace_status",
        "action_tasks",
        ["workspace", "status"],
        unique=False,
    )
    op.create_index(
        "ix_action_tasks_source_key", "action_tasks", ["source_key"], unique=False
    )
    op.create_index(
        "ix_action_tasks_owner_id", "action_tasks", ["owner_id"], unique=False
    )
    op.create_index(
        "ix_action_tasks_person_id", "action_tasks", ["person_id"], unique=False
    )

    op.create_table(
        "contact_logs",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("person_id", sa.Integer(), nullable=False),
        sa.Column("task_id", sa.Integer(), nullable=True),
        sa.Column("event_id", sa.Integer(), nullable=True),
        sa.Column("staff_user_id", sa.Integer(), nullable=True),
        sa.Column("channel", sa.String(length=32), nullable=False, server_default="whatsapp"),
        sa.Column("purpose", sa.String(length=64), nullable=False, server_default="general"),
        sa.Column("outcome", sa.String(length=64), nullable=False, server_default="reached"),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("contacted_at", sa.DateTime(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["person_id"],
            ["people.id"],
            name=op.f("fk_contact_logs_person_id_people"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["task_id"],
            ["action_tasks.id"],
            name=op.f("fk_contact_logs_task_id_action_tasks"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["event_id"],
            ["scheduled_events.id"],
            name=op.f("fk_contact_logs_event_id_scheduled_events"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["staff_user_id"],
            ["staff_users.id"],
            name=op.f("fk_contact_logs_staff_user_id_staff_users"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_contact_logs")),
    )
    op.create_index(
        "ix_contact_logs_person_contacted",
        "contact_logs",
        ["person_id", "contacted_at"],
        unique=False,
    )
    op.create_index(
        "ix_contact_logs_task_id", "contact_logs", ["task_id"], unique=False
    )


def downgrade() -> None:
    op.drop_index("ix_contact_logs_task_id", table_name="contact_logs")
    op.drop_index("ix_contact_logs_person_contacted", table_name="contact_logs")
    op.drop_table("contact_logs")

    op.drop_index("ix_action_tasks_person_id", table_name="action_tasks")
    op.drop_index("ix_action_tasks_owner_id", table_name="action_tasks")
    op.drop_index("ix_action_tasks_source_key", table_name="action_tasks")
    op.drop_index("ix_action_tasks_workspace_status", table_name="action_tasks")
    op.drop_table("action_tasks")

    with op.batch_alter_table("people", schema=None) as batch_op:
        batch_op.drop_column("is_test")
