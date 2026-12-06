
from pathlib import Path
import atexit
import os
import re
import shutil
import subprocess
import threading
import time
from typing import Any, Literal
from urllib.parse import urlsplit, urlunsplit
from urllib.request import urlopen

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
import relate

from app.services.python_scanner import PythonScanner
from app.services.graph_store import RelateGraphStore


load_dotenv(Path(__file__).resolve().parents[2] / ".env")

DATA_DIR = Path(__file__).resolve().parents[2] / "data"
DEFAULT_DATASET_FILE = "repograph_store.rl"
DATASET_SERVER_PROCESSES: dict[str, subprocess.Popen] = {}
DATASET_CREATION_LOCK = threading.Lock()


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
    dataset: str | None = None


class AgentQuestion(BaseModel):
    question: str = Field(min_length=1, max_length=2000)
    provider: str
    dataset: str | None = None


class CreateGraphRequest(BaseModel):
    name: str = Field(default="New graph", min_length=1, max_length=80)
    mode: Literal["cypher", "prompt"] = "prompt"
    query: str | None = Field(default=None, max_length=20000)
    prompt: str | None = Field(default=None, max_length=2000)


def get_dataset_files() -> list[Path]:
    return sorted(
        DATA_DIR.glob("*.rl"),
        key=lambda path: (path.name != DEFAULT_DATASET_FILE, path.name.lower()),
    )


def get_dataset_http_port(dataset_index: int) -> int:
    base_url = os.getenv("RELATE_HTTP_URL", "http://127.0.0.1:7474").rstrip("/")
    parsed_url = urlsplit(base_url)
    base_port = parsed_url.port or (443 if parsed_url.scheme == "https" else 80)
    return base_port + dataset_index


def get_dataset_base_url(dataset_index: int) -> str:
    base_url = os.getenv("RELATE_HTTP_URL", "http://127.0.0.1:7474").rstrip("/")
    parsed_url = urlsplit(base_url)
    port = get_dataset_http_port(dataset_index)
    hostname = parsed_url.hostname or "127.0.0.1"
    if ":" in hostname and not hostname.startswith("["):
        hostname = f"[{hostname}]"

    return urlunsplit((
        parsed_url.scheme,
        f"{hostname}:{port}",
        parsed_url.path,
        parsed_url.query,
        parsed_url.fragment,
    )).rstrip("/")


def get_dataset_store(dataset_id: str | None = None) -> RelateGraphStore:
    files = get_dataset_files()
    if not files:
        raise HTTPException(status_code=503, detail="No graph datasets are available.")

    selected_file = next(
        (path for path in files if path.stem == dataset_id),
        None,
    ) if dataset_id else files[0]

    if selected_file is None:
        raise HTTPException(status_code=404, detail="Dataset not found.")

    return RelateGraphStore(base_url=get_dataset_base_url(files.index(selected_file)))


def find_relate_binary() -> str:
    configured_binary = os.getenv("REPOGRAPH_RELATE_BIN")
    if configured_binary and Path(configured_binary).is_file():
        return configured_binary

    binary = shutil.which("relate")
    if binary:
        return binary

    local_binary = Path.home() / ".local" / "bin" / "relate"
    if local_binary.is_file():
        return str(local_binary)

    raise RuntimeError("Relate CLI is not available to serve the new graph.")


def start_dataset_server(dataset_file: Path) -> subprocess.Popen:
    dataset_index = get_dataset_files().index(dataset_file)
    port = get_dataset_http_port(dataset_index)
    process = subprocess.Popen(
        [
            find_relate_binary(),
            "serve",
            "--database",
            str(dataset_file),
            "--host",
            "127.0.0.1",
            "--http",
            str(port),
            "--auth",
            "none",
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )

    for _ in range(50):
        if process.poll() is not None:
            raise RuntimeError("Relate could not start the new graph service.")

        try:
            with urlopen(f"http://127.0.0.1:{port}/", timeout=0.2):
                return process
        except Exception:
            time.sleep(0.1)

    process.terminate()
    process.wait(timeout=3)
    raise RuntimeError("Relate did not become ready for the new graph.")


def stop_created_dataset_servers() -> None:
    for process in DATASET_SERVER_PROCESSES.values():
        if process.poll() is None:
            process.terminate()

    for process in DATASET_SERVER_PROCESSES.values():
        try:
            process.wait(timeout=3)
        except subprocess.TimeoutExpired:
            process.kill()


def stop_dataset_server(dataset_id: str) -> None:
    process = DATASET_SERVER_PROCESSES.pop(dataset_id, None)
    if process is None:
        return

    if process.poll() is None:
        process.terminate()

    try:
        process.wait(timeout=3)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait(timeout=3)


atexit.register(stop_created_dataset_servers)


def dataset_label(path: Path) -> str:
    stem = path.stem
    if stem.startswith("zz-created-"):
        stem = stem.removeprefix("zz-created-")
    return stem.replace("_", " ").replace("-", " ").title()


@app.get("/api/datasets")
def get_datasets():
    files = get_dataset_files()
    datasets = [
        {
            "id": path.stem,
            "label": dataset_label(path),
            "file": path.name,
        }
        for path in files
    ]
    default = next(
        (dataset["id"] for dataset in datasets if dataset["file"] == DEFAULT_DATASET_FILE),
        datasets[0]["id"] if datasets else None,
    )

    return {"datasets": datasets, "default": default}


@app.post("/api/datasets/create")
def create_graph(request: CreateGraphRequest):
    name = request.name.strip()
    prompt = (request.prompt or "").strip()
    query = (request.query or "").strip()
    if request.mode == "cypher" and query.endswith(";"):
        query = query[:-1].rstrip()

    if not name:
        raise HTTPException(status_code=422, detail="Enter a graph name.")
    if request.mode == "cypher" and not query:
        raise HTTPException(status_code=422, detail="Enter a Cypher CREATE statement.")
    if request.mode == "prompt" and not prompt:
        raise HTTPException(status_code=422, detail="Describe the graph to create.")
    try:
        if request.mode == "cypher":
            RelateGraphStore.validate_graph_creation_query(query)
        else:
            query = RelateGraphStore().generate_graph_query(
                prompt,
                graph_name=name,
            )

        with DATASET_CREATION_LOCK:
            DATA_DIR.mkdir(parents=True, exist_ok=True)
            slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-") or "graph"
            base_stem = f"zz-created-{slug}"
            dataset_stem = base_stem
            suffix = 2
            dataset_file = DATA_DIR / f"{dataset_stem}.rl"
            while dataset_file.exists():
                dataset_stem = f"{base_stem}-{suffix}"
                dataset_file = DATA_DIR / f"{dataset_stem}.rl"
                suffix += 1

            connection = None
            dataset_created = False
            process = None
            try:
                connection = relate.connect(str(dataset_file))
                dataset_created = dataset_file.exists()
                connection.execute(query)
                node_count = connection.execute(
                    "MATCH (n) RETURN count(n) AS total"
                ).fetchall()[0]["total"]
                relationship_count = connection.execute(
                    "MATCH ()-[r]->() RETURN count(r) AS total"
                ).fetchall()[0]["total"]
                connection.close()
                connection = None

                if not node_count:
                    raise ValueError("The generated graph did not create any nodes.")

                process = start_dataset_server(dataset_file)
                DATASET_SERVER_PROCESSES[dataset_stem] = process
            except Exception:
                if connection is not None:
                    connection.close()
                if process is not None:
                    process.terminate()
                    process.wait(timeout=3)
                if dataset_created:
                    dataset_file.unlink(missing_ok=True)
                raise

        catalog = get_datasets()
        dataset = next(
            item for item in catalog["datasets"] if item["id"] == dataset_stem
        )
        return {
            "dataset": dataset,
            "datasets": catalog["datasets"],
            "query": query,
            "summary": {
                "total_nodes": node_count,
                "total_edges": relationship_count,
            },
        }

    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error
    except RuntimeError as error:
        raise HTTPException(status_code=502, detail=str(error)) from error
    except Exception as error:
        raise HTTPException(status_code=502, detail="Could not create the graph dataset.") from error


@app.delete("/api/datasets/{dataset_id}")
def delete_graph(dataset_id: str):
    with DATASET_CREATION_LOCK:
        files = get_dataset_files()
        dataset_file = next(
            (path for path in files if path.stem == dataset_id),
            None,
        )
        if dataset_file is None:
            raise HTTPException(status_code=404, detail="Dataset not found.")
        if dataset_file.name == DEFAULT_DATASET_FILE:
            raise HTTPException(
                status_code=400,
                detail="The default graph cannot be removed.",
            )

        removed_index = files.index(dataset_file)
        affected_ids = [
            managed_id
            for managed_id in DATASET_SERVER_PROCESSES
            if any(path.stem == managed_id for path in files)
            and files.index(next(path for path in files if path.stem == managed_id))
            >= removed_index
        ]

        for managed_id in affected_ids:
            stop_dataset_server(managed_id)

        try:
            dataset_file.unlink()
            remaining_files = get_dataset_files()
            for managed_id in affected_ids:
                remaining_file = next(
                    (path for path in remaining_files if path.stem == managed_id),
                    None,
                )
                if remaining_file is not None:
                    DATASET_SERVER_PROCESSES[managed_id] = start_dataset_server(
                        remaining_file
                    )
        except Exception as error:
            for managed_id in affected_ids:
                stop_dataset_server(managed_id)
            raise HTTPException(
                status_code=502,
                detail="Could not remove the graph dataset.",
            ) from error

        catalog = get_datasets()
        return {"deleted": dataset_id, **catalog}


@app.get("/api/agent/providers")
def get_agent_providers():
    providers = [
        provider
        for provider, key_name in (
            ("openai", "OPENAI_API_KEY"),
            ("anthropic", "ANTHROPIC_API_KEY"),
            ("google", "GOOGLE_API_KEY"),
        )
        if os.getenv(key_name, "").strip()
    ]

    return {
        "providers": providers,
        "default": providers[0] if providers else None,
    }


@app.post("/api/agent/ask")
def ask_agent(request: AgentQuestion):
    try:
        store = get_dataset_store(request.dataset)
        result = store.ask_agent(
            question=request.question.strip(),
            provider=request.provider,
        )

        return {"success": True, **result}

    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error

    except RuntimeError as error:
        raise HTTPException(status_code=502, detail=str(error)) from error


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
def get_repository_graph(dataset: str | None = None):
    try:
        store = get_dataset_store(dataset)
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
        store = get_dataset_store(request.dataset)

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
