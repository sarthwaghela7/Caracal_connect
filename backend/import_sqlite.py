"""One-off: copy an existing SQLite database (and its uploads) into Supabase Postgres.

    DATABASE_URL=... [SUPABASE_URL=... SUPABASE_SERVICE_KEY=...] \
      python import_sqlite.py path/to/connect.db [path/to/uploads]

Safe to re-run: existing rows are skipped (ON CONFLICT DO NOTHING).
"""
import os
import sqlite3
import sys

import main  # creates the schema and the connection pool
import storage

src_db = sys.argv[1]
src_uploads = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(os.path.abspath(src_db)), "uploads")
lite = sqlite3.connect(src_db)
lite.row_factory = sqlite3.Row

with main.db() as c:
    for t in main.TABLES:  # parents before children
        try:
            rows = lite.execute(f"SELECT * FROM {t}").fetchall()
        except sqlite3.OperationalError:
            print(f"{t}: not in source, skipped")
            continue
        for r in rows:
            cols = r.keys()
            c.execute(f"INSERT INTO {t} ({','.join(cols)}) VALUES ({','.join('?' * len(cols))}) ON CONFLICT DO NOTHING",
                      tuple(r))
        print(f"{t}: {len(rows)} rows")
    # messages kept their ids, so move the sequence past them
    c.execute("SELECT setval(pg_get_serial_sequence('messages','id'), COALESCE((SELECT MAX(id) FROM messages), 1))")

n = 0
if os.path.isdir(src_uploads):
    for fid in os.listdir(src_uploads):
        with open(os.path.join(src_uploads, fid), "rb") as fh:
            storage.put(fid, fh.read(), "application/octet-stream")
        n += 1
print(f"uploads: {n} files copied to {'Supabase Storage' if storage.REMOTE else storage.LOCAL}")
main.pool.close()
