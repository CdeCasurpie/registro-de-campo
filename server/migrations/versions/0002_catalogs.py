"""Add department/contractor links, penalties and short-code rate limits."""
from alembic import op
import sqlalchemy as sa

revision = "0002_catalogs"
down_revision = "0001_initial"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "department_contractors",
        sa.Column("contractor_id", sa.String(36), sa.ForeignKey("catalog_items.id"), primary_key=True),
        sa.Column("department_id", sa.String(36), sa.ForeignKey("catalog_items.id"), primary_key=True),
    )
    op.create_index("ix_department_contractors_department_id", "department_contractors", ["department_id"])
    op.create_table(
        "penalties",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("code", sa.String(32), nullable=False, unique=True),
        sa.Column("description", sa.String(200), nullable=False),
        sa.Column("active", sa.Boolean(), nullable=False),
    )
    op.create_table(
        "activation_attempt_windows",
        sa.Column("scope", sa.String(64), primary_key=True),
        sa.Column("window", sa.Integer(), primary_key=True),
        sa.Column("attempts", sa.Integer(), nullable=False),
    )
    op.create_index("ix_activation_attempt_windows_window", "activation_attempt_windows", ["window"])


def downgrade():
    op.drop_table("activation_attempt_windows")
    op.drop_table("penalties")
    op.drop_table("department_contractors")
