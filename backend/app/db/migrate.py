from __future__ import annotations

from pathlib import Path
import sys

import psycopg

from app.core.config import settings


def run_migrations() -> None:
    if not settings.database_url:
        raise RuntimeError("DATABASE_URL is not configured")

    migrations_dir = Path(__file__).resolve().parents[2] / "migrations"
    sql_files = sorted(migrations_dir.glob("*.sql"))
    if not sql_files:
        raise RuntimeError(f"No migration files found in {migrations_dir}")

    with psycopg.connect(settings.database_url, autocommit=True) as conn:
        with conn.cursor() as cur:
            for path in sql_files:
                cur.execute(path.read_text(encoding="utf-8"))
                print(f"Applied {path.name}")


if __name__ == "__main__":
    try:
        run_migrations()
    except Exception as exc:
        print(f"Migration failed: {exc}", file=sys.stderr)
        sys.exit(1)
