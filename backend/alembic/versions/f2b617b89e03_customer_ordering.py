"""Persist saved restaurants and delivery details for customer ordering."""

from alembic import op
import sqlalchemy as sa

revision = "f2b617b89e03"
down_revision = "d8ff1e9347c4"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("orders", sa.Column("delivery", sa.JSON(), nullable=False, server_default="{}"))
    op.create_table(
        "favourites",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("user_id", sa.String(36), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("restaurant_id", sa.String(12), sa.ForeignKey("restaurants.id"), nullable=False),
        sa.Column("created_at", sa.Double(), nullable=False),
        sa.UniqueConstraint("user_id", "restaurant_id"),
    )
    op.create_index("ix_favourites_user_id", "favourites", ["user_id"])


def downgrade():
    op.drop_index("ix_favourites_user_id", "favourites")
    op.drop_table("favourites")
    op.drop_column("orders", "delivery")
