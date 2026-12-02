
from pathlib import Path
import relate


project_root = Path(__file__).resolve().parents[1]
database_path = project_root / "data" / "repograph_store.rl"

conn = relate.connect(str(database_path))

try:
    cursor = conn.execute("""
        MATCH (p:Project)-[:CONTAINS]->(f:File)
        RETURN p.name AS project, f.name AS file
    """)

    print("\n===== PROJECT FILES =====")

    for row in cursor.fetchall():
        print(row)

    cursor = conn.execute("""
        MATCH (f:File)-[:CONTAINS]->(fn:Function)
        RETURN f.name AS file, fn.name AS function
    """)

    print("\n===== FILE FUNCTIONS =====")

    for row in cursor.fetchall():
        print(row)

finally:
    conn.close()
