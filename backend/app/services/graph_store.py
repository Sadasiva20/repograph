
import json
import os
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen


class RelateGraphStore:
    """Persistent graph storage through Relate's HTTP Query API."""

    def __init__(self):
        self.base_url = os.getenv(
            "RELATE_HTTP_URL",
            "http://127.0.0.1:7474",
        ).rstrip("/")

        self.database = os.getenv("RELATE_DATABASE", "neo4j")
        self.timeout = float(os.getenv("RELATE_HTTP_TIMEOUT", "30"))

        self.query_url = (
            f"{self.base_url}/db/{self.database}/query/v2"
        )

    def _request(self, method: str, url: str, body=None) -> dict:
        payload = None

        headers = {
            "Accept": "application/json",
        }

        if body is not None:
            payload = json.dumps(body).encode("utf-8")
            headers["Content-Type"] = "application/json"

        request = Request(
            url,
            data=payload,
            headers=headers,
            method=method,
        )

        try:
            with urlopen(request, timeout=self.timeout) as response:
                return json.loads(response.read().decode("utf-8"))

        except HTTPError as error:
            response_body = error.read().decode(
                "utf-8",
                errors="replace",
            )

            try:
                details = json.loads(response_body)
                errors = details.get("errors", [])
                message = errors[0].get("message", response_body)
            except (json.JSONDecodeError, IndexError, AttributeError):
                message = response_body or str(error)

            raise RuntimeError(
                f"Relate HTTP {error.code}: {message}"
            ) from error

        except URLError as error:
            raise RuntimeError(
                f"Could not connect to Relate at {self.base_url}: "
                f"{error.reason}"
            ) from error

    @staticmethod
    def _convert_result(response: dict) -> dict:
        data = response.get("data", {})
        fields = data.get("fields", [])
        values = data.get("values", [])

        rows = [
            dict(zip(fields, row))
            for row in values
        ]

        return {
            "fields": fields,
            "rows": rows,
            "counters": response.get("counters", {}),
            "timings": response.get("timings", {}),
        }

    def _execute(self, query: str, parameters=None) -> dict:
        response = self._request(
            "POST",
            self.query_url,
            {
                "statement": query,
                "parameters": parameters or {},
                "includeCounters": True,
            },
        )

        return self._convert_result(response)

    def _run_transaction(self, statements: list[tuple[str, dict]]) -> None:
        transaction_url = f"{self.query_url}/tx"

        response = self._request(
            "POST",
            transaction_url,
            {},
        )

        transaction = response.get("transaction", {})
        transaction_id = transaction.get("id")

        if not transaction_id:
            raise RuntimeError(
                "Relate did not return a transaction ID."
            )

        current_url = f"{transaction_url}/{transaction_id}"

        try:
            for query, parameters in statements:
                self._request(
                    "POST",
                    current_url,
                    {
                        "statement": query,
                        "parameters": parameters,
                    },
                )

            self._request(
                "POST",
                f"{current_url}/commit",
                {},
            )

        except Exception:
            try:
                self._request("DELETE", current_url)
            except Exception:
                pass

            raise

    def save_scan(self, result: dict) -> None:
        """Save a repository scan in one Relate transaction."""

        project_name = result["repository"]

        file_paths = [
            item["path"] for item in result["files"]
        ]

        statements = [
            (
                """
                MERGE (p:Project {name: $name})
                """,
                {"name": project_name},
            ),
            (
                """
                UNWIND $files AS item
                MERGE (f:File {path: item.path})
                SET f.name = item.name,
                    f.language = item.language
                WITH f
                MATCH (p:Project {name: $project})
                MERGE (p)-[:CONTAINS]->(f)
                """,
                {
                    "files": result["files"],
                    "project": project_name,
                },
            ),
            (
                """
                UNWIND $classes AS item
                MATCH (f:File {path: item.file})
                MERGE (c:Class {
                    name: item.name,
                    file: item.file,
                    line: item.line
                })
                SET c.end_line = item.end_line
                MERGE (f)-[:CONTAINS]->(c)
                """,
                {"classes": result["classes"]},
            ),
            (
                """
                UNWIND $functions AS item
                MATCH (f:File {path: item.file})
                MERGE (fn:Function {
                    name: item.name,
                    file: item.file,
                    line: item.line
                })
                SET fn.end_line = item.end_line,
                    fn.is_async = item.is_async,
                    fn.is_method = item.is_method
                MERGE (f)-[:CONTAINS]->(fn)
                """,
                {"functions": result["functions"]},
            ),
            (
                """
                MATCH (source:File)-[r:IMPORTS]->(target:File)
                WHERE source.path IN $paths
                DELETE r
                """,
                {"paths": file_paths},
            ),
            (
                """
                MATCH (source:Function)-[r:CALLS]->(target:Function)
                WHERE source.file IN $paths
                   OR target.file IN $paths
                DELETE r
                """,
                {"paths": file_paths},
            ),
            (
                """
                UNWIND $imports AS item
                MATCH (source:File {path: item.file})
                MATCH (target:File {path: item.target_file})
                MERGE (source)-[:IMPORTS]->(target)
                """,
                {
                    "imports": [
                        item
                        for item in result["imports"]
                        if item.get("target_file")
                    ]
                },
            ),
            (
                """
                UNWIND $calls AS item

                MATCH (source:Function {
                    file: item.file,
                    name: item.caller_name,
                    line: item.caller_line
                })

                WITH source, item.target_name AS target_name

                MATCH (target:Function {name: target_name})

                WITH source,
                     target_name,
                     collect(DISTINCT target) AS targets

                WHERE size(targets) = 1

                UNWIND targets AS target

                MERGE (source)-[:CALLS]->(target)
                """,
                {"calls": result["calls"]},
            ),
        ]

        self._run_transaction(statements)

        print("Repository graph saved successfully.")

    def execute_cypher(
        self,
        query: str,
        parameters: dict | None = None,
        max_rows: int = 100,
    ) -> dict:
        """Execute one Cypher statement and return bounded results."""

        if not query or not query.strip():
            raise ValueError("Cypher query cannot be empty.")

        if not 1 <= max_rows <= 1000:
            raise ValueError("max_rows must be between 1 and 1000.")

        response = self._request(
            "POST",
            self.query_url,
            {
                "statement": query,
                "parameters": parameters or {},
                "includeCounters": True,
            },
        )

        result = self._convert_result(response)

        all_rows = result["rows"]

        return {
            "fields": result["fields"],
            "rows": all_rows[:max_rows],
            "row_count": len(all_rows),
            "returned_rows": min(len(all_rows), max_rows),
            "truncated": len(all_rows) > max_rows,
            "counters": result["counters"],
            "timings": result["timings"],
            "query_plan": response.get("queryPlan"),
            "profiled_query_plan": response.get("profiledQueryPlan"),
            "notifications": response.get("notifications", []),
        }

    def get_graph(self) -> dict:
        """Retrieve graph nodes and relationships from Relate."""

        nodes = {}
        edges = {}

        queries = [
            """
            MATCH (p:Project)-[:CONTAINS]->(f:File)
            RETURN p.name AS project,
                   f.path AS path,
                   f.name AS name,
                   f.language AS language
            """,
            """
            MATCH (f:File)-[:CONTAINS]->(c:Class)
            RETURN f.path AS file,
                   c.name AS name,
                   c.line AS line
            """,
            """
            MATCH (f:File)-[:CONTAINS]->(fn:Function)
            RETURN f.path AS file,
                   fn.name AS name,
                   fn.line AS line,
                   fn.is_method AS is_method
            """,
        ]

        # Project and file nodes.
        for row in self._execute(queries[0])["rows"]:
            project_id = f"project:{row['project']}"
            file_id = f"file:{row['path']}"

            nodes[project_id] = {
                "id": project_id,
                "type": "project",
                "label": row["project"],
            }

            nodes[file_id] = {
                "id": file_id,
                "type": "file",
                "label": row["name"],
                "language": row["language"],
                "path": row["path"],
            }

            edge_id = f"{project_id}->{file_id}"

            edges[edge_id] = {
                "id": edge_id,
                "source": project_id,
                "target": file_id,
                "label": "CONTAINS",
            }

        # Class nodes.
        for row in self._execute(queries[1])["rows"]:
            file_id = f"file:{row['file']}"

            class_id = (
                f"class:{row['file']}:{row['name']}:{row['line']}"
            )

            nodes[class_id] = {
                "id": class_id,
                "type": "class",
                "label": row["name"],
                "file": row["file"],
                "line": row["line"],
            }

            edge_id = f"{file_id}->{class_id}"

            edges[edge_id] = {
                "id": edge_id,
                "source": file_id,
                "target": class_id,
                "label": "CONTAINS",
            }

        # Function nodes.
        for row in self._execute(queries[2])["rows"]:
            file_id = f"file:{row['file']}"

            function_id = (
                f"function:{row['file']}:"
                f"{row['name']}:{row['line']}"
            )

            nodes[function_id] = {
                "id": function_id,
                "type": "function",
                "label": row["name"],
                "file": row["file"],
                "line": row["line"],
                "is_method": row["is_method"],
            }

            edge_id = f"{file_id}->{function_id}"

            edges[edge_id] = {
                "id": edge_id,
                "source": file_id,
                "target": function_id,
                "label": "CONTAINS",
            }

        # IMPORTS and CALLS relationships.
        relationship_query = """
            MATCH (source)-[r]->(target)
            WHERE type(r) IN ['IMPORTS', 'CALLS']
            RETURN source.path AS source_path,
                   source.file AS source_file,
                   source.name AS source_name,
                   source.line AS source_line,
                   target.path AS target_path,
                   target.file AS target_file,
                   target.name AS target_name,
                   target.line AS target_line,
                   type(r) AS relationship
        """

        for row in self._execute(relationship_query)["rows"]:
            if row["relationship"] == "IMPORTS":
                source_id = f"file:{row['source_path']}"
                target_id = f"file:{row['target_path']}"

            else:
                source_id = (
                    f"function:{row['source_file']}:"
                    f"{row['source_name']}:{row['source_line']}"
                )

                target_id = (
                    f"function:{row['target_file']}:"
                    f"{row['target_name']}:{row['target_line']}"
                )

            if source_id in nodes and target_id in nodes:
                edge_id = (
                    f"{source_id}->{target_id}:"
                    f"{row['relationship']}"
                )

                edges[edge_id] = {
                    "id": edge_id,
                    "source": source_id,
                    "target": target_id,
                    "label": row["relationship"],
                }

        return {
            "nodes": list(nodes.values()),
            "edges": list(edges.values()),
        }
