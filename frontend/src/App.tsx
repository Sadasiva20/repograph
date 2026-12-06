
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
import { Minus, Plus } from "lucide-react";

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

interface DatasetOption {
  id: string;
  label: string;
  file: string;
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

interface AgentResponse {
  answer: string;
  provider: string;
  query: string;
}

interface GraphCreationResponse {
  dataset: DatasetOption;
  datasets: DatasetOption[];
  query: string;
  summary: {
    total_nodes: number;
    total_edges: number;
  };
}

const EXAMPLE_QUERIES = [
  {
    label: "Node labels",
    query: "MATCH (n) RETURN labels(n) AS labels, keys(n) AS properties LIMIT 25",
  },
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

function nodeColor(type: string): string {
  const colors: Record<string, string> = {
    project: "#6366f1",
    file: "#0891b2",
    class: "#d97706",
    function: "#16a34a",
  };

  return colors[type] ?? "#0e7490";
}

function rememberDataset(datasetId: string): void {
  try {
    window.localStorage.setItem("repograph.activeDataset", datasetId);
  } catch {
    return;
  }
}

function getRememberedDataset(): string | null {
  try {
    return window.localStorage.getItem("repograph.activeDataset");
  } catch {
    return null;
  }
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
  const [datasets, setDatasets] = useState<DatasetOption[]>([]);
  const [selectedDataset, setSelectedDataset] = useState("");

  const [query, setQuery] = useState(
    "MATCH (n) RETURN n LIMIT 25",
  );

  const [queryLoading, setQueryLoading] = useState(false);
  const [queryError, setQueryError] = useState("");
  const [queryResult, setQueryResult] =
    useState<QueryResult | null>(null);

  const [agentProviders, setAgentProviders] = useState<string[]>([]);
  const [agentProvider, setAgentProvider] = useState("openai");
  const [agentQuestion, setAgentQuestion] = useState("");
  const [agentLoading, setAgentLoading] = useState(false);
  const [agentError, setAgentError] = useState("");
  const [agentResponse, setAgentResponse] =
    useState<AgentResponse | null>(null);

  const [createGraphOpen, setCreateGraphOpen] = useState(false);
  const [createGraphName, setCreateGraphName] = useState("New graph");
  const [createGraphMode, setCreateGraphMode] = useState<"cypher" | "prompt">("prompt");
  const [createGraphQuery, setCreateGraphQuery] = useState("");
  const [createGraphPrompt, setCreateGraphPrompt] = useState("");
  const [createGraphLoading, setCreateGraphLoading] = useState(false);
  const [createGraphError, setCreateGraphError] = useState("");
  const [createdGraph, setCreatedGraph] =
    useState<GraphCreationResponse | null>(null);
  const [removeGraphLoading, setRemoveGraphLoading] = useState(false);
  const [datasetActionError, setDatasetActionError] = useState("");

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

  const selectedDatasetLabel =
    datasets.find((dataset) => dataset.id === selectedDataset)?.label ?? "";
  const activeDataset = datasets.find(
    (dataset) => dataset.id === selectedDataset,
  );
  const canRemoveGraph =
    Boolean(activeDataset) && activeDataset?.file !== "repograph_store.rl";
  const graphNodeTypes = useMemo(
    () => [...new Set(nodes.map((node) => String(node.data.type ?? "node")))],
    [nodes],
  );

  useEffect(() => {
    let cancelled = false;

    async function loadDatasets() {
      try {
        const response = await fetch(`${API_URL}/api/datasets`);
        const data = await response.json();

        if (!response.ok) {
          throw new Error("Could not retrieve graph datasets.");
        }

        const available: DatasetOption[] = data.datasets ?? [];
        if (available.length === 0) {
          throw new Error("No graph datasets are available.");
        }

        if (!cancelled) {
          const savedDataset = getRememberedDataset();
          const activeDataset = available.some(
            (dataset) => dataset.id === savedDataset,
          )
            ? savedDataset!
            : data.default ?? available[0].id;
          setDatasets(available);
          setSelectedDataset(activeDataset);
          rememberDataset(activeDataset);
        }
      } catch (error) {
        if (!cancelled) {
          setGraphError(
            error instanceof Error
              ? error.message
              : "Could not load graph datasets.",
          );
          setGraphLoading(false);
        }
      }
    }

    void loadDatasets();

    return () => {
      cancelled = true;
    };
  }, []);

  // Load the selected graph from FastAPI.
  useEffect(() => {
    if (!selectedDataset) return;

    let cancelled = false;

    async function loadGraph() {
      setGraphLoading(true);
      setGraphError("");

      try {
        const response = await fetch(
          `${API_URL}/api/graph?dataset=${encodeURIComponent(selectedDataset)}`,
        );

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
              type: node.type.toLowerCase(),
            },
            style: {
              width: 190,
              padding: 12,
              borderRadius: 10,
              border: "1px solid #475569",
              background: nodeColor(node.type.toLowerCase()),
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
  }, [selectedDataset]);

  useEffect(() => {
    let cancelled = false;

    async function loadAgentProviders() {
      try {
        const response = await fetch(`${API_URL}/api/agent/providers`);
        const data = await response.json();

        if (!response.ok) {
          throw new Error("Could not load AI provider settings.");
        }

        if (!cancelled) {
          const providers: string[] = data.providers ?? [];
          setAgentProviders(providers);
          if (data.default) setAgentProvider(data.default);
        }
      } catch {
        if (!cancelled) setAgentProviders([]);
      }
    }

    void loadAgentProviders();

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

    if (!selectedDataset) {
      setQueryError("Choose a dataset first.");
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
          dataset: selectedDataset,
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

  async function askAgent() {
    const trimmedQuestion = agentQuestion.trim();

    if (!trimmedQuestion) {
      setAgentError("Enter a question about this graph.");
      return;
    }

    if (!selectedDataset) {
      setAgentError("Choose a dataset first.");
      return;
    }

    setAgentLoading(true);
    setAgentError("");
    setAgentResponse(null);

    try {
      const response = await fetch(`${API_URL}/api/agent/ask`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: trimmedQuestion,
          provider: agentProvider,
          dataset: selectedDataset,
        }),
      });
      const data = await response.json();

      if (!response.ok) {
        throw new Error(
          typeof data.detail === "string"
            ? data.detail
            : "The AI request failed.",
        );
      }

      setAgentResponse(data as AgentResponse);
    } catch (error) {
      setAgentError(
        error instanceof Error ? error.message : "The AI request failed.",
      );
    } finally {
      setAgentLoading(false);
    }
  }

  async function createGraph(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedName = createGraphName.trim();
    const trimmedQuery = createGraphQuery.trim();
    const trimmedPrompt = createGraphPrompt.trim();
    const hasInput = createGraphMode === "cypher"
      ? Boolean(trimmedQuery)
      : Boolean(trimmedPrompt);

    if (!trimmedName || !hasInput) {
      setCreateGraphError(
        createGraphMode === "cypher"
          ? "Enter a graph name and Cypher CREATE statement."
          : "Enter a name and describe the graph to create.",
      );
      return;
    }

    setCreateGraphLoading(true);
    setCreateGraphError("");
    setCreatedGraph(null);

    try {
      const response = await fetch(`${API_URL}/api/datasets/create`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: trimmedName,
          mode: createGraphMode,
          query: createGraphMode === "cypher" ? trimmedQuery : undefined,
          prompt: createGraphMode === "prompt" ? trimmedPrompt : undefined,
        }),
      });
      const data = await response.json();

      if (!response.ok) {
        throw new Error(
          typeof data.detail === "string"
            ? data.detail
            : "Graph creation failed.",
        );
      }

      const result = data as GraphCreationResponse;
      setDatasets(result.datasets);
      setSelectedDataset(result.dataset.id);
      rememberDataset(result.dataset.id);
      setQueryResult(null);
      setQueryError("");
      setAgentResponse(null);
      setAgentError("");
      setActiveTab("table");
      setCreatedGraph(result);
    } catch (error) {
      setCreateGraphError(
        error instanceof Error ? error.message : "Graph creation failed.",
      );
    } finally {
      setCreateGraphLoading(false);
    }
  }

  async function removeGraph() {
    const dataset = datasets.find((item) => item.id === selectedDataset);
    if (!dataset || dataset.file === "repograph_store.rl") {
      setDatasetActionError("The default graph cannot be removed.");
      return;
    }

    if (!window.confirm(`Remove "${dataset.label}"? This permanently deletes the graph.`)) {
      return;
    }

    setRemoveGraphLoading(true);
    setDatasetActionError("");

    try {
      const response = await fetch(
        `${API_URL}/api/datasets/${encodeURIComponent(dataset.id)}`,
        { method: "DELETE" },
      );
      const data = await response.json();

      if (!response.ok) {
        throw new Error(
          typeof data.detail === "string"
            ? data.detail
            : "Graph removal failed.",
        );
      }

      const available: DatasetOption[] = data.datasets ?? [];
      const nextDataset = data.default ?? available[0]?.id ?? "";
      setDatasets(available);
      setSelectedDataset(nextDataset);
      if (nextDataset) rememberDataset(nextDataset);
      setCreatedGraph(null);
      setQueryResult(null);
      setQueryError("");
      setAgentResponse(null);
      setAgentError("");
    } catch (error) {
      setDatasetActionError(
        error instanceof Error ? error.message : "Graph removal failed.",
      );
    } finally {
      setRemoveGraphLoading(false);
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
            <h2>Graph explorer</h2>
            <p>
              Explore connected nodes and relationships in the selected dataset.
            </p>
          </div>

          <div className="graph-heading-tools">
            <div className="dataset-actions">
              <label className="dataset-picker">
                Dataset
                <select
                  value={selectedDataset}
                  onChange={(event) => {
                    setSelectedDataset(event.target.value);
                    rememberDataset(event.target.value);
                    setDatasetActionError("");
                    setQueryResult(null);
                    setQueryError("");
                    setAgentResponse(null);
                    setAgentError("");
                  }}
                  disabled={datasets.length < 2 || graphLoading || queryLoading || agentLoading || createGraphLoading || removeGraphLoading}
                  aria-label="Select graph dataset"
                >
                  {datasets.map((dataset) => (
                    <option key={dataset.id} value={dataset.id}>
                      {dataset.label}
                    </option>
                  ))}
                </select>
              </label>

              <button
                className="graph-action-button create-graph-toggle"
                onClick={() => {
                  setCreateGraphOpen((open) => !open);
                  setCreateGraphError("");
                }}
                title="Create graph"
                aria-label="Create graph"
                aria-expanded={createGraphOpen}
                aria-controls="create-graph-panel"
                type="button"
                disabled={createGraphLoading || removeGraphLoading}
              >
                <Plus size={18} aria-hidden="true" />
              </button>
              <button
                className="graph-action-button remove-graph-toggle"
                onClick={() => void removeGraph()}
                title="Remove graph"
                aria-label="Remove graph"
                aria-disabled={!canRemoveGraph}
                type="button"
                disabled={removeGraphLoading || graphLoading || queryLoading || agentLoading || createGraphLoading}
              >
                <Minus size={18} aria-hidden="true" />
              </button>
            </div>

            {datasetActionError && (
              <p className="dataset-action-error" role="alert">
                {datasetActionError}
              </p>
            )}

            <div className="graph-legend">
              {graphNodeTypes.slice(0, 5).map((type) => (
                <span key={type}>
                  <i style={{ background: nodeColor(type) }} /> {type}
                </span>
              ))}
            </div>
          </div>
        </div>

        {createGraphOpen && (
          <section
            className="create-graph-panel"
            id="create-graph-panel"
            aria-label="Create graph"
          >
            <form className="create-graph-form" onSubmit={createGraph}>
              <div className="create-graph-mode" role="group" aria-label="Graph creation mode">
                <button
                  className={createGraphMode === "cypher" ? "active" : ""}
                  onClick={() => {
                    setCreateGraphMode("cypher");
                    setCreateGraphError("");
                  }}
                  aria-pressed={createGraphMode === "cypher"}
                  type="button"
                >
                  Cypher
                </button>
                <button
                  className={createGraphMode === "prompt" ? "active" : ""}
                  onClick={() => {
                    setCreateGraphMode("prompt");
                    setCreateGraphError("");
                  }}
                  aria-pressed={createGraphMode === "prompt"}
                  type="button"
                >
                  Describe
                </button>
              </div>
              <label>
                Graph name
                <input
                  value={createGraphName}
                  onChange={(event) => setCreateGraphName(event.target.value)}
                  maxLength={80}
                  placeholder="Project knowledge"
                />
              </label>
              <label>
                {createGraphMode === "cypher" ? "Cypher CREATE statement" : "Describe the graph"}
                <textarea
                  value={createGraphMode === "cypher" ? createGraphQuery : createGraphPrompt}
                  onChange={(event) => {
                    if (createGraphMode === "cypher") {
                      setCreateGraphQuery(event.target.value);
                    } else {
                      setCreateGraphPrompt(event.target.value);
                    }
                  }}
                  maxLength={createGraphMode === "cypher" ? 20000 : 2000}
                  spellCheck={createGraphMode !== "cypher"}
                  rows={4}
                  placeholder={createGraphMode === "cypher"
                    ? "CREATE (ada:Person {name: 'Ada'}), (grace:Person {name: 'Grace'}), (ada)-[:KNOWS]->(grace)"
                    : "A small graph of teams, projects, and the people who work on them"}
                />
              </label>
              <div className="create-graph-footer">
                <button
                  className="run-button"
                  disabled={
                    createGraphLoading ||
                    !(createGraphMode === "cypher"
                      ? createGraphQuery.trim()
                      : createGraphPrompt.trim())
                  }
                  type="submit"
                >
                  {createGraphLoading ? (
                    <>
                      <span className="button-spinner" />
                      Creating...
                    </>
                  ) : (
                    "Create and activate"
                  )}
                </button>
              </div>
            </form>

            {createGraphError && (
              <div className="query-error agent-error" role="alert">
                <strong>Graph creation failed</strong>
                <span>{createGraphError}</span>
              </div>
            )}

            {createdGraph && (
              <div className="create-graph-result" aria-live="polite">
                <p>
                  {createdGraph.dataset.label} is active · data/{createdGraph.dataset.file} · {createdGraph.summary.total_nodes} nodes · {createdGraph.summary.total_edges} relationships
                </p>
                <details>
                  <summary>Cypher used</summary>
                  <pre>{createdGraph.query}</pre>
                </details>
              </div>
            )}
          </section>
        )}

        {/* Interactive repository graph */}
        <section className="graph-container">
          {graphLoading && (
            <div className="graph-message">
              Loading graph dataset...
            </div>
          )}

          {graphError && (
            <div className="graph-message graph-error">
              {graphError}
            </div>
          )}

          {!graphLoading && !graphError && nodes.length === 0 && (
            <div className="graph-message">
              No graph data in this dataset.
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
                    return nodeColor(String(node.data.type ?? "node"));
                }}
                maskColor="rgba(2, 6, 23, 0.7)"
              />
            </ReactFlow>
          )}
        </section>

        {/* Ask the graph through an AI provider */}
        <section className="agent-workspace">
          <div className="query-heading">
            <div>
              <span className="section-eyebrow">AI AGENT</span>
              <h2>Ask the graph</h2>
              <p>Answers are grounded in read-only queries against Relate.</p>
            </div>

            {agentProviders.length > 1 && (
              <label className="agent-provider-label">
              <select
                value={agentProvider}
                onChange={(event) => setAgentProvider(event.target.value)}
                disabled={agentLoading}
                aria-label="Select AI model"
              >
                {agentProviders.map((provider) => (
                  <option key={provider} value={provider}>
                    {{
                      openai: "OpenAI",
                      anthropic: "Anthropic",
                      google: "Google",
                    }[provider] ?? provider}
                  </option>
                ))}
              </select>
              </label>
            )}
          </div>

          <div className="agent-form">
            <textarea
              value={agentQuestion}
              onChange={(event) => setAgentQuestion(event.target.value)}
              aria-label="Question about the selected graph"
              placeholder="What connects the main entities in this graph?"
              maxLength={2000}
              rows={3}
              disabled={agentProviders.length === 0 || agentLoading}
            />
            <button
              className="run-button"
              onClick={() => void askAgent()}
              disabled={agentProviders.length === 0 || agentLoading}
              type="button"
            >
              {agentLoading ? (
                <>
                  <span className="button-spinner" />
                  Thinking...
                </>
              ) : (
                "Ask graph"
              )}
            </button>
          </div>

          {agentError && (
            <div className="query-error agent-error">
              <strong>Agent request failed</strong>
              <span>{agentError}</span>
            </div>
          )}

          {agentResponse && (
            <div className="agent-answer" aria-live="polite">
              <p>{agentResponse.answer}</p>
              <details>
                <summary>Generated Cypher</summary>
                <pre>{agentResponse.query}</pre>
              </details>
            </div>
          )}
        </section>

        {/* Cypher query workspace */}
        <section className="query-workspace">
          <div className="query-heading">
            <div>
              <span className="section-eyebrow">DATASET</span>
              <h2>Cypher query</h2>
              <p>
                Query the selected graph directly with Cypher.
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
              placeholder="Enter a Cypher query for this dataset..."
            />

            <div className="editor-footer">
              <span className="editor-info">
                {selectedDatasetLabel || "Relate"} · Maximum 100 displayed rows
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
