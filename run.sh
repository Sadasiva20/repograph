
#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="$ROOT_DIR/backend"
FRONTEND_DIR="$ROOT_DIR/frontend"
VENV_DIR="$ROOT_DIR/.venv"
DATA_DIR="$ROOT_DIR/data"
DATABASE_FILE="$DATA_DIR/repograph_store.rl"

RELATE_PID=""
BACKEND_PID=""
FRONTEND_PID=""

cleanup() {
    echo ""
    echo "Stopping RepoGraph..."

    for pid in "$FRONTEND_PID" "$BACKEND_PID" "$RELATE_PID"; do
        if [[ -n "$pid" ]]; then
            kill "$pid" 2>/dev/null || true
        fi
    done

    wait 2>/dev/null || true
}

trap cleanup EXIT INT TERM

echo "================================"
echo "       RepoGraph Launcher"
echo "================================"

# Check required dependencies
for cmd in python3 node npm curl; do
    if ! command -v "$cmd" >/dev/null 2>&1; then
        echo "Error: $cmd is not installed."
        exit 1
    fi
done

# Locate Relate CLI
RELATE_BIN="$(command -v relate || true)"

if [[ -z "$RELATE_BIN" && -x "$HOME/.local/bin/relate" ]]; then
    RELATE_BIN="$HOME/.local/bin/relate"
fi

if [[ -z "$RELATE_BIN" ]]; then
    echo "Error: Relate CLI not found."
    exit 1
fi

# Check project directories
for dir in "$BACKEND_DIR" "$FRONTEND_DIR"; do
    if [[ ! -d "$dir" ]]; then
        echo "Error: Missing directory: $dir"
        exit 1
    fi
done

# Create root virtual environment if missing
if [[ ! -x "$VENV_DIR/bin/python" ]]; then
    echo "Creating root Python virtual environment..."
    python3 -m venv "$VENV_DIR"
fi

PYTHON="$VENV_DIR/bin/python"

echo "Using Python: $("$PYTHON" --version)"
echo "Using Relate: $RELATE_BIN"

# Ensure data directory exists
mkdir -p "$DATA_DIR"

# Install backend dependencies
echo "Checking backend dependencies..."
"$PYTHON" -m pip install --disable-pip-version-check \
    fastapi "uvicorn[standard]" relate-db python-multipart

# Install frontend dependencies if needed
echo "Checking frontend dependencies..."

cd "$FRONTEND_DIR"

if [[ ! -d node_modules ]]; then
    npm install
fi

# Start Relate
echo "Starting Relate database..."

"$RELATE_BIN" serve \
    --database "$DATABASE_FILE" \
    --host 127.0.0.1 \
    --http 7474 \
    --mcp 8001 \
    --origin http://127.0.0.1:5173 \
    --auth none &

RELATE_PID=$!

# Wait for Relate HTTP API
echo "Waiting for Relate HTTP API..."

RELATE_READY=0

for attempt in $(seq 1 30); do
    if ! kill -0 "$RELATE_PID" 2>/dev/null; then
        echo "Error: Relate process exited unexpectedly."
        exit 1
    fi

    if curl --silent --fail \
        http://127.0.0.1:7474/ >/dev/null; then
        RELATE_READY=1
        break
    fi

    sleep 1
done

if [[ "$RELATE_READY" -ne 1 ]]; then
    echo "Error: Relate did not become available within 30 seconds."
    exit 1
fi

echo "Relate HTTP API is ready."

# Start backend
echo "Starting backend..."

cd "$BACKEND_DIR"

"$PYTHON" -m uvicorn app.main:app \
    --reload \
    --host 127.0.0.1 \
    --port 8000 &

BACKEND_PID=$!

# Start frontend
echo "Starting frontend..."

cd "$FRONTEND_DIR"

npm run dev -- --host 127.0.0.1 --port 5173 &

FRONTEND_PID=$!

echo ""
echo "RepoGraph is starting."
echo "Frontend:  http://127.0.0.1:5173"
echo "Backend:   http://127.0.0.1:8000"
echo "API docs:  http://127.0.0.1:8000/docs"
echo "Relate:    http://127.0.0.1:7474"
echo "MCP:       http://127.0.0.1:8001"
echo ""
echo "Press Ctrl+C to stop all services."

wait
