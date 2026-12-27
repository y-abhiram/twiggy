"""Persist explicit conversation constraints across local and provider-planned edits."""

from alembic import op
import sqlalchemy as sa

revision = "a3c92e6b1407"
down_revision = "f2b617b89e03"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("conversations", sa.Column("constraints", sa.JSON(), nullable=False, server_default="{}"))


def downgrade():
    op.drop_column("conversations", "constraints")
