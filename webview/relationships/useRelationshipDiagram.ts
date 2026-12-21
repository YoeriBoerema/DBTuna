import { useEffect, useMemo, useRef, useState } from "react";
import {
  useNodesState,
  useEdgesState,
  type Node,
  type ReactFlowInstance,
} from "@xyflow/react";
import type { RelationshipGraph } from "../../src/extension/metadata/relationshipGraph";
import { schemaStyles } from "./colors";
import {
  applyRoutes,
  diagramEdges,
  diagramNodes,
  prepareRerouting,
} from "./diagram";
import { layoutRelationships } from "./layout";
import { measureTables } from "./measure";
import { optimizeRoutes, validRoute } from "./router";
import type { RelationshipEdge } from "./RoutedEdge";

declare function acquireVsCodeApi(): { postMessage(message: unknown): void };
const vscode = acquireVsCodeApi();

export function useRelationshipDiagram() {
  const [graph, setGraph] = useState<RelationshipGraph>();
  const palette = useMemo(
    () => schemaStyles(graph?.tables.map((table) => table.schema) ?? []),
    [graph],
  );
  const [error, setError] = useState("");
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<RelationshipEdge>([]);
  const [revision, setRevision] = useState(0);
  const [routingStatus, setRoutingStatus] = useState("");
  const [routingBusy, setRoutingBusy] = useState(false);
  const routingController = useRef<AbortController | undefined>(undefined);
  const [flow, setFlow] = useState<ReactFlowInstance<Node, RelationshipEdge>>();

  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.data?.type === "GRAPH") setGraph(event.data.graph);
    };
    window.addEventListener("message", receive);
    vscode.postMessage({ type: "READY" });
    return () => {
      window.removeEventListener("message", receive);
      routingController.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!graph) return;
    let disposed = false;
    const controller = new AbortController();
    routingController.current?.abort();
    routingController.current = controller;
    setRoutingBusy(true);
    setError("");
    const currentGraph = graph;
    async function layout() {
      try {
        await document.fonts.ready;
        const result = await layoutRelationships(
          currentGraph,
          measureTables(currentGraph.tables),
          controller.signal,
        );
        if (disposed || controller.signal.aborted) return;
        setRoutingStatus(`${result.routing.after.crossings} line crossings`);
        setNodes(diagramNodes(currentGraph, result, palette));
        setEdges(diagramEdges(currentGraph, result));
        requestAnimationFrame(() => {
          if (!disposed) void flow?.fitView({ padding: 0.15 });
        });
      } catch {
        if (!disposed && !controller.signal.aborted)
          setError("Could not lay out this database diagram.");
      } finally {
        if (!disposed && routingController.current === controller)
          setRoutingBusy(false);
      }
    }
    void layout();
    return () => {
      disposed = true;
      controller.abort();
    };
  }, [graph, setNodes, setEdges, revision, flow, palette]);

  const reroute = async () => {
    if (!graph || !flow || routingBusy) return;
    const controller = new AbortController();
    routingController.current?.abort();
    routingController.current = controller;
    setRoutingBusy(true);
    setRoutingStatus("Finding clearer routes…");
    try {
      const { requests, obstacles, sides } = prepareRerouting(
        graph,
        flow.getNodes(),
        flow.getEdges(),
        measureTables(graph.tables),
      );
      const result = await optimizeRoutes(
        requests,
        obstacles,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      if (
        !requests.every((request) =>
          validRoute(request, result.routes.get(request.id)!, obstacles),
        )
      ) {
        setRoutingStatus(
          "Could not route safely in these positions. Move tables farther apart or use Auto layout.",
        );
        return;
      }
      setEdges((previous) => applyRoutes(previous, sides, result.routes));
      setRoutingStatus(`${result.after.crossings} line crossings`);
    } catch {
      if (!controller.signal.aborted)
        setRoutingStatus(
          "Could not reroute these connections. Try Auto layout.",
        );
    } finally {
      if (routingController.current === controller) setRoutingBusy(false);
    }
  };

  return {
    graph,
    palette,
    error,
    nodes,
    edges,
    onNodesChange,
    onEdgesChange,
    setFlow,
    routingStatus,
    routingBusy,
    reroute,
    autoLayout: () => setRevision((value) => value + 1),
    tablesMoved: () =>
      setRoutingStatus(
        "Tables moved. Use Reroute lines to update connections.",
      ),
  };
}
