# RepoGraph

**An interactive codebase relationship explorer powered by Relate.**

RepoGraph analyzes Python repositories, extracts their structural relationships, stores the resulting graph in **Relate**, and visualizes how files, classes, and functions connect.

It combines static code analysis, graph persistence, Cypher queries, and interactive visualization to make unfamiliar codebases easier to understand.

## Project Goals

Understanding an unfamiliar codebase can be challenging. Developers often need to navigate multiple files manually to understand how components depend on one another.

RepoGraph aims to simplify this process by:

- **Automatically analyzing repositories:** Scan Python source files and extract code structures.
- **Mapping code relationships:** Identify file dependencies, imports, and function calls.
- **Building a code graph:** Store extracted entities and relationships in Relate.
- **Visualizing code structure:** Display the repository as an interactive graph.
- **Querying repository relationships:** Use Cypher to explore stored graph data.
- **Supporting AI-agent integration:** Make the graph accessible through Relate's MCP service.

## Supported Entities

| Entity | Description |
|---|---|
| `Project` | The analyzed repository |
| `File` | A Python source file |
| `Class` | A class defined in a source file |
| `Function` | A function or method defined in a source file |

## Supported Relationships

| Relationship | Description |
|---|---|
| `CONTAINS` | Projects contain files; files contain classes and functions |
| `IMPORTS` | A Python file imports another local file |
| `CALLS` | A function calls another function when the target can be resolved |

## Technology Stack

### Backend

- **Python** — backend language and source-code analysis
- **FastAPI** — REST API framework
- **Uvicorn** — ASGI server
- **Python AST** — Python source-code parsing and analysis
- **Relate (`relate-db`)** — embedded graph database and Cypher query engine
- **Relate HTTP Query API** — application access to the graph database

### Frontend

- **React** — user interface
- **TypeScript** — frontend development
- **Vite** — development server and build tooling
- **React Flow (`@xyflow/react`)** — interactive graph visualization
- **Lucide React** — interface icons

### Graph and Agent Integration

- **Cypher** — graph querying and exploration
- **Relate MCP service** — exposes graph database capabilities to compatible AI clients

## Architecture

RepoGraph uses Relate as its graph data store.

The application consists of three primary components:

1. **Frontend:** Displays the repository graph and provides a Cypher query workspace.
2. **FastAPI backend:** Scans repositories, manages graph operations, and exposes application API endpoints.
3. **Relate:** Stores graph data, executes Cypher queries, and provides HTTP and MCP interfaces.

```text
                   RepoGraph
                       |
          +------------+------------+
          |                         |
      Frontend                 FastAPI Backend
       React                       Python
          |                         |
          |                    Python Scanner
          |                         |
          |                    Graph Store
          |                         |
          +-------------------------+
                       |
                 Relate Database
                       |
             +---------+---------+
             |         |         |
           Cypher     HTTP       MCP
             |         |         |
          Queries   Backend API  AI Clients
```

The Relate database runs as a local service for the application. The backend communicates with its HTTP Query API, while compatible AI clients can connect through its MCP interface.

The frontend communicates with FastAPI rather than implementing the MCP protocol itself.

## Project Structure

```text
repograph/
├── backend/
│   ├── app/
│   │   ├── main.py
│   │   └── services/
│   │       ├── python_scanner.py
│   │       └── graph_store.py
│   └── ...
│
├── frontend/
│   ├── src/
│   │   ├── App.tsx
│   │   └── App.css
│   ├── package.json
│   └── ...
│
├── data/
│   └── repograph_store.rl
│
├── samples/
│   └── sample_app/
│
├── .venv/
├── run.sh
└── README.md
```

The `data/` directory contains the persistent Relate database. The active database file is:

```text
data/repograph_store.rl
```

Preserve this file to retain previously scanned graph data.

## Prerequisites

Install the following before setting up the project:

| Requirement | Purpose |
|---|---|
| Python 3 | Backend runtime |
| Node.js | Frontend runtime |
| npm | Frontend dependency management |
| Relate CLI | Starts the Relate database and its services |
| Git | Repository management |

The Relate CLI must be available in your `PATH` or at `~/.local/bin/relate`.

## Installation

Clone the repository:

```bash
git clone <YOUR_GITHUB_REPOSITORY_URL>
cd repograph
```

Install the Relate CLI separately if it is not already installed. Follow the official Relate installation instructions.

The project launcher handles the remaining local setup, including:

- Creating the root Python virtual environment if needed.
- Checking and installing backend dependencies.
- Installing frontend dependencies when `node_modules` is missing.
- Creating the data directory.
- Starting Relate, FastAPI, and Vite.

## Running Locally

Start all application services from the project root:

```bash
chmod +x run.sh
./run.sh
```

The launcher starts the following services:

| Service | Address | Purpose |
|---|---|---|
| Frontend | `http://127.0.0.1:5173` | Interactive RepoGraph interface |
| FastAPI | `http://127.0.0.1:8000` | Application backend |
| FastAPI Docs | `http://127.0.0.1:8000/docs` | Interactive API documentation |
| Relate HTTP | `http://127.0.0.1:7474` | Cypher Query API |
| Relate MCP | `http://127.0.0.1:8001` | MCP service |

Open the frontend in your browser:

```text
http://127.0.0.1:5173
```

Press `Ctrl+C` in the launcher terminal to stop the services.

**Development security:** The local Relate instance uses `--auth none` and binds to loopback addresses. This configuration is intended only for trusted local development. Configure authentication and appropriate network restrictions before exposing services beyond the local machine.

## Using RepoGraph

### 1. Scan a Python repository

With all services running, send a POST request to the scan endpoint.

Example using the included sample repository:

```bash
curl -X POST http://127.0.0.1:8000/api/scan \
  -H "Content-Type: application/json" \
  -d '{"repository_path":"/absolute/path/to/repograph/samples/sample_app"}'
```

Replace the repository path with the absolute path of the Python repository you want to analyze.

A successful scan returns a summary similar to:

```json
{
  "message": "Repository scanned and saved successfully.",
  "repository": "sample_app",
  "files": 3,
  "classes": 1,
  "functions": 5,
  "imports": 2,
  "calls": 5
}
```

The scanner extracts repository structures and relationships and saves them to Relate.

### 2. Explore the graph

Open the frontend:

```text
http://127.0.0.1:5173
```

The graph visualization displays the repository's entities and relationships.

The interface provides:

- Interactive graph navigation.
- Visual differentiation between entity types.
- Node and relationship counts.
- A Cypher query workspace.
- Tabular and JSON query result views.

### 3. Query the graph with Cypher

RepoGraph exposes a Cypher endpoint through FastAPI.

Example:

```bash
curl -X POST http://127.0.0.1:8000/api/cypher \
  -H "Content-Type: application/json" \
  -d '{
    "query": "MATCH (n) RETURN count(n) AS total_nodes",
    "parameters": {},
    "max_rows": 100
  }'
```

Example queries:

**Count all graph nodes**

```cypher
MATCH (n)
RETURN count(n) AS total_nodes
```

**Count all relationships**

```cypher
MATCH ()-[r]->()
RETURN count(r) AS total_relationships
```

**List all functions**

```cypher
MATCH (f:Function)
RETURN f
LIMIT 25
```

**Find imported files**

```cypher
MATCH (source:File)-[:IMPORTS]->(target:File)
RETURN source.name AS source_file,
       target.name AS imported_file
```

**Explore function calls**

```cypher
MATCH (caller:Function)-[:CALLS]->(callee:Function)
RETURN caller.name AS caller,
       callee.name AS callee
```

The query workspace supports displaying results as tables or JSON.

The `max_rows` parameter controls the number of rows returned by the application wrapper. It is not a server-side Relate query limit.

## Backend API

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/health` | Check backend and Relate availability |
| POST | `/api/scan` | Scan a repository and persist its graph |
| GET | `/api/graph` | Retrieve graph nodes and relationships |
| POST | `/api/cypher` | Execute a Cypher query against Relate |

### Cypher Request Format

```json
{
  "query": "MATCH (n) RETURN n LIMIT 10",
  "parameters": {},
  "max_rows": 100
}
```

- `query`: Cypher statement to execute.
- `parameters`: Optional Cypher query parameters.
- `max_rows`: Maximum number of rows returned by the application wrapper.

## Graph Data Model

RepoGraph uses the following graph structure:

```text
Project
  └── CONTAINS → File
                    ├── CONTAINS → Class
                    └── CONTAINS → Function

File ── IMPORTS ──→ File

Function ── CALLS ──→ Function
```

The graph is stored in Relate, which provides graph persistence and Cypher-based querying.

## Persistence

RepoGraph stores graph data in a native Relate database file:

```text
data/repograph_store.rl
```

The database persists independently of the frontend and FastAPI processes.

Restarting the application does not require rescanning a repository whose graph data is already stored.

Keep the `data/` directory when preserving existing graph data. Do not delete or replace the active database file unless you intend to reset the stored graph.

## MCP Integration

Relate provides an MCP service that allows compatible AI clients to interact with the graph database.

The local MCP service is started by the project launcher at:

```text
http://127.0.0.1:8001
```

MCP and Cypher have different responsibilities:

- **Cypher** provides the graph query language.
- **MCP** provides a standardized interface through which AI clients can discover and invoke available tools.

Both interfaces operate against the Relate database rather than maintaining separate graph copies.

MCP client compatibility and end-to-end agent workflows should be verified as part of the integration testing process.

## Current Implementation

The current implementation includes:

- Python repository scanning using AST.
- Extraction of files, classes, functions, and methods.
- Local Python import detection.
- Function-call relationship extraction.
- Relate graph persistence.
- Cypher execution through the Relate HTTP Query API.
- FastAPI endpoints for scanning, graph retrieval, health checks, and Cypher queries.
- Interactive React Flow graph visualization.
- Frontend Cypher query editor.
- Tabular and JSON query result views.
- Relate HTTP and MCP services started through the unified launcher.
- Persistent graph data across application restarts.

## Future Improvements

Potential areas for development include:

- Improved graph layout and navigation.
- Relationship-type filtering and graph exploration controls.
- More accurate function-call resolution.
- Support for additional programming languages.
- Code dependency and change-impact analysis.
- Natural-language questions about repository structure.
- Richer AI-agent workflows through MCP.
- More detailed query result rendering for graph nodes and relationships.
- Improved handling of large repositories and graph visualization performance.

## License

Add the project's chosen license here before public distribution.
