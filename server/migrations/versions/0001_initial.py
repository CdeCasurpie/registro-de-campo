"""Create catalogs, activations, devices and audit events."""
from alembic import op
import sqlalchemy as sa

revision = "0001_initial"
down_revision = None
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "catalog_items", sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("kind", sa.String(12), nullable=False),
        sa.Column("name", sa.String(100), nullable=False),
        sa.Column("normalized", sa.String(200), nullable=False),
        sa.Column("active", sa.Boolean(), nullable=False),
        sa.UniqueConstraint("kind", "normalized"), sa.CheckConstraint("kind IN ('department', 'contractor')"),
    )
    op.create_index("ix_catalog_items_kind", "catalog_items", ["kind"])
    op.create_table(
        "activations", sa.Column("code_hash", sa.String(64), primary_key=True),
        sa.Column("alias", sa.String(32), nullable=False),
        sa.Column("expires_at", sa.Integer(), nullable=False), sa.Column("used_at", sa.Integer()),
    )
    op.create_table(
        "devices", sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("alias", sa.String(32), nullable=False),
        sa.Column("token_hash", sa.String(64), nullable=False, unique=True),
        sa.Column("active", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.Integer(), nullable=False), sa.Column("last_seen_at", sa.Integer()),
    )
    op.create_index("ix_devices_alias", "devices", ["alias"])
    op.create_table(
        "audit_events", sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("device_id", sa.String(36), sa.ForeignKey("devices.id"), nullable=False),
        sa.Column("kind", sa.String(20), nullable=False),
        sa.Column("occurred_at", sa.Integer(), nullable=False), sa.Column("received_at", sa.Integer(), nullable=False),
        sa.Column("app_version", sa.String(24), nullable=False), sa.Column("report_id", sa.String(36)),
        sa.Column("revision", sa.Integer()), sa.Column("photo_count", sa.Integer()),
        sa.Column("department_id", sa.String(36), sa.ForeignKey("catalog_items.id")),
        sa.Column("contractor_id", sa.String(36), sa.ForeignKey("catalog_items.id")),
        sa.Column("error_code", sa.String(32)),
        sa.UniqueConstraint("device_id", "report_id", "revision"),
    )
    for name in ("device_id", "kind", "received_at", "error_code"):
        op.create_index(f"ix_audit_events_{name}", "audit_events", [name])


def downgrade():
    for name in ("audit_events", "devices", "activations", "catalog_items"):
        op.drop_table(name)
