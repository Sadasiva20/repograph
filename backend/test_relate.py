
import relate

conn = relate.connect("../data/repo_graph.rl")

try:
    conn.execute("""
        CREATE (f:File {name: 'auth.py'}),
               (fn:Function {name: 'authenticate_user'}),
               (f)-[:CONTAINS]->(fn)
    """)

    cursor = conn.execute("""
        MATCH (f:File)-[:CONTAINS]->(fn:Function)
        RETURN f.name AS file, fn.name AS function
    """)

    print("Graph results:")
    for row in cursor.fetchall():
        print(row)

finally:
    conn.close()
