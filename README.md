# RepoGraph

**Explore codebases as connected graphs using Relate, Cypher, and an interactive React interface.**

## Use Case

Understanding an unfamiliar codebase often requires tracing dependencies across files, locating function calls, and understanding how different components relate to one another.

RepoGraph addresses this problem by scanning Python repositories and representing their structure as a graph. Developers can explore the resulting relationships visually or query them using Cypher.

The primary relationships include:

- **CONTAINS:** Connects projects to files and files to classes and functions.
- **IMPORTS:** Represents dependencies between Python source files.
- **CALLS:** Represents function-to-function calls.

The goal is to make codebase structure easier to understand, navigate, and investigate.

## How It Uses Relate

RepoGraph uses Relate as its primary graph database for storing, querying, and exploring repository relationships.

- **Mode:** Single-file storage.
- **Why this mode:** A single persistent database file makes the graph easy to manage, transport, and include with the project. It preserves scanned repository data across application restarts without requiring a separate database deployment.
- **What the graph models:**

| Graph entity | Description |
|---|---|
| Project | The scanned repository |
| File | Python source files |
| Class | Classes defined in source files |
| Function | Functions and methods defined in source files |

| Relationship | Description |
|---|---|
| CONTAINS | Connects projects to files and files to classes and functions |
| IMPORTS | Represents dependencies between source files |
| CALLS | Represents function-to-function calls |

Relate is launched locally by the RepoGraph startup script. The backend communicates with the Relate database through its HTTP Query API and executes Cypher queries against the same persistent graph used by the frontend.

Relate also provides a Model Context Protocol (MCP) interface, allowing compatible AI clients to connect to the graph database.

## Technology Stack

### Backend
- Python
- FastAPI
- Uvicorn
- Python AST for source-code analysis
- Relate graph database
- Cypher query language

### Frontend
- React
- TypeScript
- Vite
- React Flow
- Lucide icons

### Database and Integration
- Relate HTTP Query API
- Cypher
- Relate MCP interface

## Architecture

```text
                RepoGraph
                    |
          +---------+---------+
          |                   |
       Frontend             Backend
       React UI             FastAPI
          |                   |
          |             Python Scanner
          |                   |
          |              Graph Store
          |                   |
          +--------+----------+
                   |
               Relate
            Graph Database
                   |
          +--------+--------+
          |                 |
       Cypher              MCP
       Queries          Interface
```

The frontend communicates with the FastAPI backend. The backend handles repository scanning, graph operations, and Cypher query execution through Relate.

Relate is the source of truth for the graph data. The frontend displays graph information retrieved from the backend rather than maintaining a separate graph database.

## Project Structure

```text
repograph/
├── backend/
│   └── app/
│       ├── main.py
│       └── services/
│           ├── graph_store.py
│           └── python_scanner.py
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

## Setup and Run

### Prerequisites

Install the following:

- Python 3
- Node.js and npm
- Git
- Relate CLI

Install the Relate CLI using the official installation instructions:

https://relatedb.ai/

### Clone the repository

```bash
git clone https://github.com/Sadasiva20/repograph.git
cd repograph
```

### Configure environment variables

The root `.env.example` file is a template for optional AI providers. Copy it to `.env` in the repository root:

```bash
cp .env.example .env
```

Edit `.env` and add a key only for a provider you want to use with **Ask the graph**:

```dotenv
OPENAI_API_KEY=
ANTHROPIC_API_KEY=
GOOGLE_API_KEY=
```

These keys are optional. Creating a graph from a description or from Cypher uses the local description compiler and Relate; it does not require an AI key. AI keys are used by the separate **Ask the graph** feature. Keep `.env` private and do not commit it. Restart RepoGraph after changing provider keys.

### Start RepoGraph

Make the startup script executable:

```bash
chmod +x run.sh
```

Start the application:

```bash
./run.sh
```

On Windows, run the PowerShell launcher from the repository root:

```powershell
.\run.ps1
```

If PowerShell's execution policy blocks the script, run it for the current process with:

```powershell
powershell -ExecutionPolicy Bypass -File .\run.ps1
```

The startup script checks the required dependencies, creates the root Python virtual environment if necessary, installs backend dependencies, checks frontend dependencies, and starts Relate, FastAPI, and the Vite development server.

### Application URLs

| Service | URL |
|---|---|
| Frontend | http://127.0.0.1:5173 |
| Backend API | http://127.0.0.1:8000 |
| API documentation | http://127.0.0.1:8000/docs |
| Relate HTTP API | http://127.0.0.1:7474 |
| Relate MCP | http://127.0.0.1:8001 |

The current development configuration uses local loopback addresses and disables Relate authentication. Do not expose these services to an untrusted network without configuring appropriate authentication and access controls.

Press `Ctrl+C` in the startup terminal to stop the application services.

## Using RepoGraph

### 1. Scan a repository

Enter a local Python repository path in the frontend and start the scan.

Alternatively, use the backend API:

```bash
curl -X POST http://127.0.0.1:8000/api/scan \
  -H "Content-Type: application/json" \
  -d '{
    "repository_path": "/path/to/python/repository"
  }'
```

The scanner analyzes Python source files and extracts:

- Projects and source files
- Classes
- Functions and methods
- Import relationships
- Function call relationships

The extracted information is stored in Relate.

### 2. Explore the graph

The frontend displays the scanned repository as an interactive graph.

Users can explore the nodes and relationships to understand how source files, classes, and functions connect.

### 3. Query the graph using Cypher

RepoGraph includes a Cypher query workspace for executing queries against the Relate database.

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

**Find functions**

```cypher
MATCH (f:Function)
RETURN f
LIMIT 25
```

**Find imported files**

```cypher
MATCH (source:File)-[:IMPORTS]->(target:File)
RETURN source.path, target.path
LIMIT 25
```

**Explore function calls**

```cypher
MATCH (caller:Function)-[:CALLS]->(target:Function)
RETURN caller.name, target.name
LIMIT 25
```

The query workspace displays the returned fields, results, execution information, and errors.

Queries can also be submitted through the backend API:

```bash
curl -X POST http://127.0.0.1:8000/api/cypher \
  -H "Content-Type: application/json" \
  -d '{
    "query": "MATCH (n) RETURN count(n) AS total_nodes",
    "max_rows": 100
  }'
```

The `max_rows` parameter controls the number of rows returned by the application. It is an application-level result limit, not a native server-side Relate query limit.

### 4. Create a graph from a description or Cypher

Select **Create graph** beside the dataset picker. Enter a graph name, then choose a creation mode:

- **Describe:** Write what entities and relationships the graph should contain. This mode builds Cypher locally and does not require an AI provider.
- **Cypher:** Enter a single Cypher `CREATE` statement directly.

For example, this description creates three named people and connects each pair with both relationship types:

```text
Create people named Bob, Alice, Jacob and label as friends and coworkers.
```

Description mode recognizes common entity categories such as people, teams, projects, tasks, documents, products, locations, and repositories. It also recognizes common relationship language, including “work on,” “owns,” “manages,” and “depends on.” Explicit people names are stored as `Person` nodes; relationship labels such as friends and coworkers become relationship types. For best results, name the entities explicitly and state how they relate.

The equivalent direct Cypher can be entered in **Cypher** mode:

```cypher
CREATE (bob:Person {name: 'Bob'}),
       (alice:Person {name: 'Alice'}),
       (jacob:Person {name: 'Jacob'}),
       (bob)-[:FRIENDS]->(alice),
       (bob)-[:FRIENDS]->(jacob),
       (alice)-[:FRIENDS]->(jacob),
       (bob)-[:COWORKERS]->(alice),
       (bob)-[:COWORKERS]->(jacob),
       (alice)-[:COWORKERS]->(jacob);
```

Use one `CREATE` statement. A trailing semicolon is accepted. The app rejects multiple statements and non-`CREATE` clauses to keep graph creation isolated. Each successful creation writes a new file under `data/` (for example, `data/zz-created-friends-and-coworkers.rl`), starts a Relate service for it, and selects it as the active dataset. Existing graph files are not replaced. Use the dataset picker to switch between the new graph and other datasets.

## API Endpoints

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/health` | Checks backend and Relate connectivity |
| GET | `/api/datasets` | Lists available local graph datasets |
| POST | `/api/datasets/create` | Creates and activates a graph from a description or Cypher |
| POST | `/api/scan` | Scans a Python repository |
| GET | `/api/graph` | Retrieves graph nodes and relationships |
| POST | `/api/cypher` | Executes a Cypher query |

## Graph Model

The current graph schema represents Python repository structure.

```text
(Project)
    |
    | CONTAINS
    v
  (File)
    |
    +------ CONTAINS ------> (Class)
    |
    +------ CONTAINS ------> (Function)
    |
    +------ IMPORTS -------> (File)

(Function)
    |
    +------ CALLS ---------> (Function)
```

This structure allows RepoGraph to explore repository organization, file dependencies, and function call relationships.

## Where the Data Lives

RepoGraph uses Relate's **single-file storage mode**.

The persistent database is located at:

```text
data/repograph_store.rl
```

This file stores the graph data created during repository scans.

The database is managed by the local Relate process launched by `run.sh`. The FastAPI backend communicates with that process through the Relate HTTP Query API.

Graph data persists when RepoGraph is stopped and restarted. Existing graph data can therefore be queried again without rescanning the repository.

Keep this file when preserving the project's scanned graph data. Do not delete or replace it unless you intentionally want to reset the database.

## MCP Integration

Relate provides an MCP interface alongside its HTTP Query API.

MCP and Cypher serve different purposes:

- **Cypher** is the query language used to retrieve and manipulate graph data.
- **MCP** provides a standardized interface through which compatible AI clients can discover and invoke available tools.

RepoGraph launches Relate with its MCP interface enabled. This provides an integration point for AI-assisted graph exploration.

End-to-end MCP client interactions and agent workflows remain subject to integration testing.

## Current Implementation and Future Improvements

Current functionality includes:

- Python repository scanning
- Extraction of files, classes, functions, imports, and function calls
- Persistent graph storage using Relate
- Interactive graph visualization
- Cypher query execution through the backend
- Relate HTTP Query API integration
- Relate MCP interface enabled through the local database process

Potential improvements include:

- Natural-language graph queries through an AI agent
- Automatic Cypher generation from user questions
- Variable definitions and variable relationships in the graph
- More advanced dependency and data-flow analysis
- Expanded language support
- Improved graph filtering and navigation

## License

License information to be added.
