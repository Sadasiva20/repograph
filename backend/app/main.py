
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from app.services.python_scanner import PythonScanner
from app.services.graph_store import RelateGraphStore


app = FastAPI(
    title="RepoGraph API",
    description="Explore codebase relationships using Relate.",
    version="0.2.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class ScanRequest(BaseModel):
    repository_path: str


class CypherRequest(BaseModel):
    query: str = Field(min_length=1)
    parameters: dict[str, Any] = Field(default_factory=dict)
    max_rows: int = Field(default=100, ge=1, le=1000)


@app.get("/api/health")
def health_check():
    try:
        store = RelateGraphStore()

        result = store.execute_cypher(
            "RETURN 1 AS connected",
            max_rows=1,
        )

        return {
            "status": "healthy",
            "application": "RepoGraph",
            "relate": "connected",
            "database": "repograph_store.rl",
        }

    except Exception as error:
        raise HTTPException(
            status_code=503,
            detail=f"Relate database unavailable: {error}",
        ) from error


@app.post("/api/scan")
def scan_repository(request: ScanRequest):
    try:
        repository_path = Path(
            request.repository_path
        ).expanduser().resolve()

        if not repository_path.exists():
            raise HTTPException(
                status_code=404,
                detail="Repository directory not found.",
            )

        if not repository_path.is_dir():
            raise HTTPException(
                status_code=400,
                detail="The supplied path must be a directory.",
            )

        scanner = PythonScanner(str(repository_path))
        result = scanner.scan()

        if not result["files"]:
            raise HTTPException(
                status_code=400,
                detail="No valid Python files were found.",
            )

        store = RelateGraphStore()
        store.save_scan(result)

        return {
            "message": "Repository scanned and saved successfully.",
            "repository": result["repository"],
            "files": len(result["files"]),
            "classes": len(result["classes"]),
            "functions": len(result["functions"]),
            "imports": len(result["imports"]),
            "calls": len(result["calls"]),
        }

    except HTTPException:
        raise

    except Exception as error:
        raise HTTPException(
            status_code=500,
            detail=str(error),
        ) from error


@app.get("/api/graph")
def get_repository_graph():
    try:
        store = RelateGraphStore()
        graph = store.get_graph()

        return {
            "nodes": graph["nodes"],
            "edges": graph["edges"],
            "summary": {
                "total_nodes": len(graph["nodes"]),
                "total_edges": len(graph["edges"]),
            },
        }

    except Exception as error:
        raise HTTPException(
            status_code=500,
            detail=str(error),
        ) from error


@app.post("/api/cypher")
def execute_cypher(request: CypherRequest):
    try:
        store = RelateGraphStore()

        result = store.execute_cypher(
            query=request.query,
            parameters=request.parameters,
            max_rows=request.max_rows,
        )

        return {
            "success": True,
            **result,
        }

    except ValueError as error:
        raise HTTPException(
            status_code=400,
            detail=str(error),
        ) from error

    except Exception as error:
        raise HTTPException(
            status_code=502,
            detail=str(error),
        ) from error
