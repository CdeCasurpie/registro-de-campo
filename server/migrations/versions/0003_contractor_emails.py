"""Add optional contractor email recipients without changing existing catalogs."""
from alembic import op
import sqlalchemy as sa

revision = "0003_contractor_emails"
down_revision = "0002_catalogs"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "contractor_emails",
        sa.Column("contractor_id", sa.String(36), sa.ForeignKey("catalog_items.id"), primary_key=True),
        sa.Column("normalized", sa.String(254), primary_key=True),
        sa.Column("email", sa.String(254), nullable=False),
    )


def downgrade():
    op.drop_table("contractor_emails")
