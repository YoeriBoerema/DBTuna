import React, { useEffect, useState, useMemo } from "react";
import { createRoot } from "react-dom/client";
import { ReactFlow, Background, Controls, MiniMap } from "@xyflow/react";
import { displayedEdges } from "./diagram";
import { nodeTypes } from "./nodes";
import { RoutedEdge } from "./RoutedEdge";
import { useRelationshipDiagram } from "./useRelationshipDiagram";
import "@xyflow/react/dist/style.css";
import "./style.css";

const edgeTypes = { routed: RoutedEdge };

function App() {
  const diagram = useRelationshipDiagram();
  const { graph, palette, routingBusy } = diagram;
  const tableSchemas = useMemo(
    () => new Map(graph?.tables.map((table) => [table.id, table.schema]) ?? []),
    [graph],
  );
  const [selection, setSelection] = useState("");
  const [activeRelationship, setActiveRelationship] = useState<string>();
  const clearSelection = () => {
    setActiveRelationship(undefined);
    setSelection("");
  };
  useEffect(() => {
    const clear = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setActiveRelationship(undefined);
        setSelection("");
      }
    };
    window.addEventListener("keydown", clear);
    return () => window.removeEventListener("keydown", clear);
  }, []);
  return (
    <main>
      <header>
        <h1>Table relationships{graph ? ` · ${graph.schema}` : ""}</h1>
        <div className="diagram-actions">
          <button
            onClick={() => void diagram.reroute()}
            disabled={!graph?.tables.length || routingBusy}
          >
            Reroute lines
          </button>
          <button
            onClick={diagram.autoLayout}
            disabled={!graph?.tables.length || routingBusy}
          >
            Auto layout
          </button>
        </div>
        <p>
          {graph
            ? `${graph.tables.length} tables · ${graph.relationships.length} foreign keys`
            : "Loading…"}{" "}
          · Arrows point from referencing table to referenced table. Drag
          tables, scroll to zoom. Lines use the source schema’s color and
          pattern.
          {diagram.routingStatus ? ` · ${diagram.routingStatus}` : ""}
        </p>
      </header>
      {diagram.error ? (
        <p role="alert">{diagram.error}</p>
      ) : graph && !graph.tables.length ? (
        <p className="empty">No visible tables in this database.</p>
      ) : (
        <ReactFlow
          nodes={diagram.nodes}
          edges={displayedEdges(
            diagram.edges,
            tableSchemas,
            palette,
            activeRelationship,
          )}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onInit={diagram.setFlow}
          onNodesChange={diagram.onNodesChange}
          onNodeDragStop={diagram.tablesMoved}
          onEdgesChange={diagram.onEdgesChange}
          fitView
          minZoom={0.05}
          maxZoom={2}
          nodesConnectable={false}
          onPaneClick={clearSelection}
          onEdgeClick={(_, edge) => {
            setActiveRelationship(edge.data?.relationshipId);
            setSelection(
              `${edge.label}: ${(edge.data?.columns as string[]).join(", ")}`,
            );
          }}
        >
          <Background />
          <Controls />
          <MiniMap pannable zoomable />
        </ReactFlow>
      )}
      <footer>
        {selection ||
          (graph?.relationships.length === 0
            ? "No declared foreign keys found. Tables without relationships are still shown."
            : "Click a relationship to inspect its column mapping. Only metadata visible to your database account is shown.")}
      </footer>
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
