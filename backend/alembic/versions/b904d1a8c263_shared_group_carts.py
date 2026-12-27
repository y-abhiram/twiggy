"""Shared group carts with owned contributions and checkout binding."""

from alembic import op
import sqlalchemy as sa

revision = "b904d1a8c263"
down_revision = "a3c92e6b1407"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "group_sessions",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("owner_id", sa.String(36), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("restaurant_id", sa.String(12), sa.ForeignKey("restaurants.id"), nullable=False),
        sa.Column("name", sa.String(80), nullable=False),
        sa.Column("invite_token", sa.String(64), unique=True, nullable=False),
        sa.Column("invite_expires_at", sa.Double(), nullable=False),
        sa.Column("status", sa.String(12), nullable=False),
        sa.Column("created_at", sa.Double(), nullable=False),
    )
    op.create_index("ix_group_sessions_owner_id", "group_sessions", ["owner_id"])
    op.create_table(
        "group_members",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("group_id", sa.String(36), sa.ForeignKey("group_sessions.id"), nullable=False),
        sa.Column("user_id", sa.String(36), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("display_name", sa.String(60), nullable=False),
        sa.Column("joined_at", sa.Double(), nullable=False),
        sa.UniqueConstraint("group_id", "user_id"),
    )
    op.create_index("ix_group_members_group_id", "group_members", ["group_id"])
    op.create_index("ix_group_members_user_id", "group_members", ["user_id"])
    op.create_table(
        "group_items",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("group_id", sa.String(36), sa.ForeignKey("group_sessions.id"), nullable=False),
        sa.Column("user_id", sa.String(36), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("dish_id", sa.String(12), sa.ForeignKey("dishes.id"), nullable=False),
        sa.Column("quantity", sa.Integer(), nullable=False),
        sa.UniqueConstraint("group_id", "user_id", "dish_id"),
        sa.CheckConstraint("quantity > 0 AND quantity <= 100"),
    )
    op.create_index("ix_group_items_group_id", "group_items", ["group_id"])
    op.add_column("confirmations", sa.Column("group_id", sa.String(36), nullable=True))
    with op.batch_alter_table("confirmations") as batch:
        batch.create_foreign_key("fk_confirmations_group_id", "group_sessions", ["group_id"], ["id"])
        batch.create_index("ix_confirmations_group_id", ["group_id"])


def downgrade():
    with op.batch_alter_table("confirmations") as batch:
        batch.drop_index("ix_confirmations_group_id")
        batch.drop_constraint("fk_confirmations_group_id", type_="foreignkey")
        batch.drop_column("group_id")
    for table in ("group_items", "group_members", "group_sessions"):
        op.drop_table(table)
