import type { CSSProperties } from "react";
import { MarkerType, type Node } from "@xyflow/react";
import type { RelationshipGraph } from "../../src/extension/metadata/relationshipGraph";
import type { SchemaStyle } from "./colors";
import type { RelationshipEdge } from "./RoutedEdge";
import {
  chooseConnectionSides,
  columnAnchor,
  handleId,
  pairId,
  schemaId,
  type ConnectionSides,
  type Point,
  type TableSize,
  type layoutRelationships,
} from "./layout";
import { reconnectRoute, type RouteRequest } from "./router";

type RelationshipLayout = Awaited<ReturnType<typeof layoutRelationships>>;
type Palette = Map<string, SchemaStyle>;

export function diagramNodes(
  graph: RelationshipGraph,
  layout: RelationshipLayout,
  palette: Palette,
): Node[] {
  const groups = layout.groups.map((group) => {
    const schema = JSON.parse(group.id)[1] as string;
    const style = palette.get(schema);
    return {
      id: group.id,
      type: "schema",
      data: { label: schema, pattern: style?.dashArray ?? "" },
      position: { x: group.x ?? 0, y: group.y ?? 0 },
      style: {
        width: group.width,
        height: group.height,
        "--schema-color": style?.color,
      } as CSSProperties,
      className: "schema-group",
      selectable: false,
    };
  });
  const tables = graph.tables.map((table) => {
    const parentId = schemaId(table.schema);
    const parent = layout.positions.get(parentId)!;
    const position = layout.positions.get(table.id)!;
    return {
      id: table.id,
      type: "table",
      data: { table },
      style: {
        "--schema-color": palette.get(table.schema)?.color,
      } as CSSProperties,
      parentId,
      extent: "parent" as const,
      position: { x: position.x - parent.x, y: position.y - parent.y },
    };
  });
  // React Flow requires parents before their children.
  return [...groups, ...tables];
}

export function diagramEdges(
  graph: RelationshipGraph,
  layout: RelationshipLayout,
): RelationshipEdge[] {
  return graph.relationships.flatMap((edge) =>
    edge.columnPairs.map((pair, index) => {
      const id = pairId(edge.id, index);
      const sides = layout.sides.get(id)!;
      return {
        id,
        source: edge.source,
        target: edge.target,
        sourceHandle: handleId("source", pair.source, sides.source),
        targetHandle: handleId("target", pair.target, sides.target),
        label: edge.name,
        type: "routed",
        markerEnd: { type: MarkerType.ArrowClosed },
        style: {
          stroke: "var(--vscode-textLink-foreground, #70aaff)",
          strokeWidth: 2,
        },
        labelStyle: { fill: "var(--vscode-editor-foreground)" },
        labelBgStyle: { fill: "var(--vscode-editor-background)" },
        data: {
          relationshipId: edge.id,
          columns: [`${pair.source} → ${pair.target}`],
          route: layout.routes.get(id),
        },
      };
    }),
  );
}

export function prepareRerouting(
  graph: RelationshipGraph,
  nodes: Node[],
  edges: RelationshipEdge[],
  sizes: Map<string, TableSize>,
) {
  const nodesById = new Map(nodes.map((node) => [node.id, node]));
  const obstacles = graph.tables.map((table) => {
    const node = nodesById.get(table.id)!;
    const parent = node.parentId
      ? nodesById.get(node.parentId)?.position
      : undefined;
    return {
      id: table.id,
      x: node.position.x + (parent?.x ?? 0),
      y: node.position.y + (parent?.y ?? 0),
      ...sizes.get(table.id)!,
    };
  });
  const boxes = new Map(obstacles.map((box) => [box.id, box]));
  const edgesById = new Map(edges.map((edge) => [edge.id, edge]));
  const sides = new Map<string, ConnectionSides>();
  const requests: RouteRequest[] = graph.relationships.flatMap((edge) =>
    edge.columnPairs.map((pair, index) => {
      const id = pairId(edge.id, index);
      const source = boxes.get(edge.source)!;
      const target = boxes.get(edge.target)!;
      const anchors = chooseConnectionSides(
        source,
        target,
        pair.source,
        pair.target,
        source.id === target.id,
      );
      sides.set(id, anchors);
      return {
        id,
        source: edge.source,
        target: edge.target,
        points: reconnectRoute(
          edgesById.get(id)?.data?.route ?? [],
          columnAnchor(source, pair.source, anchors.source),
          columnAnchor(target, pair.target, anchors.target),
          anchors.source,
          anchors.target,
        ),
      };
    }),
  );
  return { obstacles, sides, requests };
}

export function applyRoutes(
  edges: RelationshipEdge[],
  sides: Map<string, ConnectionSides>,
  routes: Map<string, Point[]>,
): RelationshipEdge[] {
  return edges.map((edge) => {
    const anchors = sides.get(edge.id)!;
    const source = JSON.parse(edge.sourceHandle!) as ["source", string];
    const target = JSON.parse(edge.targetHandle!) as ["target", string];
    return {
      ...edge,
      sourceHandle: handleId(source[0], source[1], anchors.source),
      targetHandle: handleId(target[0], target[1], anchors.target),
      data: { ...edge.data!, route: routes.get(edge.id) },
    };
  });
}

export function displayedEdges(
  edges: RelationshipEdge[],
  tableSchemas: Map<string, string>,
  palette: Palette,
  activeRelationship?: string,
): RelationshipEdge[] {
  return edges.map((edge) => {
    const active = activeRelationship === edge.data?.relationshipId;
    const schemaStyle = palette.get(tableSchemas.get(edge.source) ?? "");
    const color = schemaStyle?.color ?? "var(--schema-palette-0)";
    return {
      ...edge,
      zIndex: active ? 1001 : 0,
      className: active
        ? "relationship-highlight"
        : activeRelationship
          ? "relationship-dimmed"
          : undefined,
      style: {
        ...edge.style,
        stroke: color,
        strokeWidth: active ? 4 : 2.5,
        strokeDasharray: schemaStyle?.dashArray ?? "",
        strokeLinecap: "round" as const,
        opacity: activeRelationship && !active ? 0.14 : 1,
      },
      markerEnd: { type: MarkerType.ArrowClosed, color },
    };
  });
}
