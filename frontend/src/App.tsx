
import {
  useEffect,
  useMemo,
  useState,
  type KeyboardEvent,
} from "react";

import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  type Node,
  type Edge,
} from "@xyflow/react";

import "@xyflow/react/dist/style.css";
import "./App.css";

const API_URL = "http://127.0.0.1:8000";

interface GraphNode {
  id: string;
  type: string;
  label: string;
  path?: string;
  file?: string;
  line?: number;
}

interface GraphEdge {
  id: string;
  source: string;
  target: string;
  label: string;
}

interface GraphData {
  nodes: GraphNode[];
  edges: GraphEdge[];
  summary: {
    total_nodes: number;
    total_edges: number;
  };
}

interface QueryResult {
  fields?: string[];
  rows?: Record<string, unknown>[];
  counters?: Record<string, number>;
  timings?: {
    elapsed_ms?: number;
  };
  [key: string]: unknown;
}

const EXAMPLE_QUERIES = [
  {
    label: "All nodes",
    query: "MATCH (n) RETURN n LIMIT 25",
  },
  {
    label: "All relationships",
    query: "MATCH (a)-[r]->(b) RETURN a, r, b LIMIT 25",
  },
  {
    label: "Functions",
    query: "MATCH (f:Function) RETURN f LIMIT 25",
  },
  {
    label: "Imports",
    query: "MATCH (a)-[r:IMPORTS]->(b) RETURN a, r, b LIMIT 25",
  },
  {
    label: "Function calls",
    query: "MATCH (a)-[r:CALLS]->(b) RETURN a, r, b LIMIT 25",
  },
];

function formatValue(value: unknown): string {
  if (value === null || value === undefined) {
    return "null";
  }

  if (typeof value === "object") {
    return JSON.stringify(value, null, 2);
  }

  return String(value);
}

function App() {
  const [nodes, setNodes] = useState<Node[]>([]);
  const [edges, setEdges] = useState<Edge[]>([]);

  const [summary, setSummary] = useState({
    total_nodes: 0,
    total_edges: 0,
  });

  const [graphLoading, setGraphLoading] = useState(true);
  const [graphError, setGraphError] = useState("");

  const [query, setQuery] = useState(
    "MATCH (n) RETURN n LIMIT 25",
  );

  const [queryLoading, setQueryLoading] = useState(false);
  const [queryError, setQueryError] = useState("");
  const [queryResult, setQueryResult] =
    useState<QueryResult | null>(null);

  const [activeTab, setActiveTab] = useState<"table" | "json">(
    "table",
  );

  const resultRows = useMemo(
    () => queryResult?.rows ?? [],
    [queryResult],
  );

  const resultFields = useMemo(() => {
    if (queryResult?.fields?.length) {
      return queryResult.fields;
    }

    if (resultRows.length > 0) {
      return Object.keys(resultRows[0]);
    }

    return [];
  }, [queryResult, resultRows]);

  // Load the repository graph from FastAPI.
  useEffect(() => {
    let cancelled = false;

    async function loadGraph() {
      try {
        const response = await fetch(`${API_URL}/api/graph`);

        if (!response.ok) {
          throw new Error("Could not retrieve graph data.");
        }

        const data: GraphData = await response.json();

        if (cancelled) return;

        const positionedNodes: Node[] = data.nodes.map(
          (node, index) => ({
            id: node.id,
            position: {
              x: 100 + (index % 3) * 260,
              y: 100 + Math.floor(index / 3) * 150,
            },
            data: {
              label: `${node.type.toUpperCase()}\n${node.label}`,
            },
            style: {
              width: 190,
              padding: 12,
              borderRadius: 10,
              border: "1px solid #475569",
              background:
                node.type === "project"
                  ? "#312e81"
                  : node.type === "file"
                    ? "#164e63"
                    : node.type === "class"
                      ? "#713f12"
                      : "#14532d",
              color: "#f8fafc",
              fontSize: 13,
              whiteSpace: "pre-line",
            },
          }),
        );

        const graphEdges: Edge[] = data.edges.map((edge) => ({
          id: edge.id,
          source: edge.source,
          target: edge.target,
          label: edge.label,
          animated: false,
          style: {
            stroke: "#64748b",
            strokeWidth: 2,
          },
          labelStyle: {
            fill: "#cbd5e1",
            fontSize: 11,
          },
          labelBgStyle: {
            fill: "#1e293b",
          },
        }));

        setNodes(positionedNodes);
        setEdges(graphEdges);
        setSummary(data.summary);
      } catch (error) {
        if (!cancelled) {
          setGraphError(
            error instanceof Error
              ? error.message
              : "Could not load graph.",
          );
        }
      } finally {
        if (!cancelled) {
          setGraphLoading(false);
        }
      }
    }

    loadGraph();

    return () => {
      cancelled = true;
    };
  }, []);

  // Execute Cypher through the FastAPI backend.
  async function runQuery() {
    const trimmedQuery = query.trim();

    if (!trimmedQuery) {
      setQueryError("Enter a Cypher query first.");
      return;
    }

    setQueryLoading(true);
    setQueryError("");
    setQueryResult(null);

    try {
      const response = await fetch(`${API_URL}/api/cypher`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          query: trimmedQuery,
          parameters: {},
          max_rows: 100,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(
          typeof data.detail === "string"
            ? data.detail
            : "Query execution failed.",
        );
      }

      const result = (data.result ?? data) as QueryResult;

      setQueryResult(result);
      setActiveTab("table");
    } catch (error) {
      setQueryError(
        error instanceof Error
          ? error.message
          : "An unexpected error occurred.",
      );
    } finally {
      setQueryLoading(false);
    }
  }

  // Ctrl+Enter or Cmd+Enter executes the current query.
  function handleEditorKeyDown(
    event: KeyboardEvent<HTMLTextAreaElement>,
  ) {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();

      if (!queryLoading) {
        void runQuery();
      }
    }
  }

  return (
    <main className="app">
      {/* Application header */}
      <header className="app-header">
        <div className="brand">
          <div className="brand-icon">R</div>

          <div>
            <h1>RepoGraph</h1>
            <p>Codebase intelligence workspace</p>
          </div>
        </div>

        <div className="header-right">
          <div className="connection-status">
            <span className="status-dot" />
            Relate connected
          </div>

          <div className="graph-stats">
            <div className="stat">
              <span className="stat-value">
                {summary.total_nodes}
              </span>
              <span className="stat-label">Nodes</span>
            </div>

            <div className="stat">
              <span className="stat-value">
                {summary.total_edges}
              </span>
              <span className="stat-label">Relationships</span>
            </div>
          </div>
        </div>
      </header>

      <section className="workspace">
        {/* Repository graph heading */}
        <div className="section-heading">
          <div>
            <span className="section-eyebrow">EXPLORER</span>
            <h2>Repository graph</h2>
            <p>
              Explore files, functions, classes, and dependencies.
            </p>
          </div>

          <div className="graph-legend">
            <span>
              <i className="legend-project" /> Project
            </span>
            <span>
              <i className="legend-file" /> File
            </span>
            <span>
              <i className="legend-class" /> Class
            </span>
            <span>
              <i className="legend-function" /> Function
            </span>
          </div>
        </div>

        {/* Interactive repository graph */}
        <section className="graph-container">
          {graphLoading && (
            <div className="graph-message">
              Loading repository graph...
            </div>
          )}

          {graphError && (
            <div className="graph-message graph-error">
              {graphError}
            </div>
          )}

          {!graphLoading && !graphError && nodes.length === 0 && (
            <div className="graph-message">
              No graph data yet. Scan a repository to get started.
            </div>
          )}

          {!graphLoading && !graphError && nodes.length > 0 && (
            <ReactFlow
              nodes={nodes}
              edges={edges}
              fitView
              fitViewOptions={{ padding: 0.2 }}
              nodesDraggable
              nodesConnectable={false}
              elementsSelectable
            >
              <Background color="#334155" gap={22} />
              <Controls />

              <MiniMap
                nodeColor={(node) => {
                  const label = String(node.data.label);

                  if (label.startsWith("PROJECT")) return "#6366f1";
                  if (label.startsWith("FILE")) return "#0891b2";
                  if (label.startsWith("CLASS")) return "#d97706";

                  return "#16a34a";
                }}
                maskColor="rgba(2, 6, 23, 0.7)"
              />
            </ReactFlow>
          )}
        </section>

        {/* Cypher query workspace */}
        <section className="query-workspace">
          <div className="query-heading">
            <div>
              <span className="section-eyebrow">DATABASE</span>
              <h2>Cypher query</h2>
              <p>
                Query your repository graph directly through Relate.
              </p>
            </div>

            <span className="query-language">CYPHER</span>
          </div>

          {/* Example queries */}
          <div className="example-queries">
            <span className="example-label">Examples</span>

            {EXAMPLE_QUERIES.map((example) => (
              <button
                key={example.label}
                className="example-button"
                onClick={() => {
                  setQuery(example.query);
                  setQueryError("");
                }}
                type="button"
              >
                {example.label}
              </button>
            ))}
          </div>

          {/* Query editor */}
          <div className="editor-container">
            <div className="editor-toolbar">
              <span>Query editor</span>
              <span className="keyboard-hint">
                Ctrl + Enter to run
              </span>
            </div>

            <textarea
              className="query-editor"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={handleEditorKeyDown}
              spellCheck={false}
              aria-label="Cypher query editor"
              placeholder="Enter a Cypher query..."
            />

            <div className="editor-footer">
              <span className="editor-info">
                Relate · neo4j database · Maximum 100 displayed rows
              </span>

              <button
                className="run-button"
                onClick={() => void runQuery()}
                disabled={queryLoading}
                type="button"
              >
                {queryLoading ? (
                  <>
                    <span className="button-spinner" />
                    Running...
                  </>
                ) : (
                  <>
                    <span>▶</span>
                    Run query
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Query results */}
          <div className="results-panel">
            <div className="results-header">
              <div className="results-tabs">
                <button
                  className={activeTab === "table" ? "active" : ""}
                  onClick={() => setActiveTab("table")}
                  type="button"
                >
                  Table
                </button>

                <button
                  className={activeTab === "json" ? "active" : ""}
                  onClick={() => setActiveTab("json")}
                  type="button"
                >
                  JSON
                </button>
              </div>

              {queryResult && (
                <div className="result-metadata">
                  <span>{resultRows.length} rows</span>

                  {typeof queryResult.timings?.elapsed_ms === "number" && (
                    <span>
                      {queryResult.timings.elapsed_ms.toFixed(2)} ms
                    </span>
                  )}
                </div>
              )}
            </div>

            {queryError && (
              <div className="query-error">
                <strong>Query failed</strong>
                <span>{queryError}</span>
              </div>
            )}

            {!queryError && !queryResult && (
              <div className="empty-results">
                Run a Cypher query to see results here.
              </div>
            )}

            {!queryError && queryResult && activeTab === "table" && (
              <div className="results-table-wrapper">
                {resultFields.length > 0 && resultRows.length > 0 ? (
                  <table className="results-table">
                    <thead>
                      <tr>
                        {resultFields.map((field) => (
                          <th key={field}>{field}</th>
                        ))}
                      </tr>
                    </thead>

                    <tbody>
                      {resultRows.map((row, index) => (
                        <tr key={index}>
                          {resultFields.map((field) => (
                            <td key={field}>
                              <pre>{formatValue(row[field])}</pre>
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <div className="empty-results">
                    Query completed successfully. No rows returned.
                  </div>
                )}
              </div>
            )}

            {!queryError && queryResult && activeTab === "json" && (
              <pre className="json-results">
                {JSON.stringify(queryResult, null, 2)}
              </pre>
            )}

            {queryResult?.counters && (
              <div className="query-counters">
                {Object.entries(queryResult.counters)
                  .filter(([, value]) => value !== 0)
                  .map(([key, value]) => (
                    <span key={key}>
                      {key.replaceAll("_", " ")}: {value}
                    </span>
                  ))}
              </div>
            )}
          </div>
        </section>
      </section>
    </main>
  );
}

export default App;
