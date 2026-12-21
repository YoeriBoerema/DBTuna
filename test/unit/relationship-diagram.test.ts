import { test } from "node:test";
import assert from "node:assert/strict";
import type { RelationshipGraph } from "../../src/extension/metadata/relationshipGraph";
import { schemaStyles } from "../../webview/relationships/colors";
import {
  applyRoutes,
  diagramEdges,
  diagramNodes,
  displayedEdges,
  prepareRerouting,
} from "../../webview/relationships/diagram";
import {
  layoutRelationships,
  schemaId,
  type TableSize,
} from "../../webview/relationships/layout";
import { optimizeRoutes, validRoute } from "../../webview/relationships/router";

test("dragging schemas and tables preserves composite mappings, self-loops and relationship highlighting", async () => {
  const graph: RelationshipGraph = {
    schema: "catalog",
    tables: [
      {
        id: "orders",
        schema: 'sales,"region"',
        name: "orders",
        columns: ['tenant,"id"', "parent"],
        external: false,
      },
      {
        id: "customers",
        schema: "accounts",
        name: "customers",
        columns: ["tenant", "id"],
        external: true,
      },
    ],
    relationships: [
      {
        id: 'foreign,"key"',
        name: "customer",
        source: "orders",
        target: "customers",
        columns: [],
        columnPairs: [
          { source: 'tenant,"id"', target: "tenant" },
          { source: "parent", target: "id" },
        ],
      },
      {
        id: "self",
        name: "parent_order",
        source: "orders",
        target: "orders",
        columns: [],
        columnPairs: [{ source: "parent", target: 'tenant,"id"' }],
      },
    ],
  };
  const sizes = new Map<string, TableSize>(
    graph.tables.map((table) => [
      table.id,
      {
        width: 260,
        height: 200,
        ports: Object.fromEntries(
          table.columns.map((column, index) => [column, 100 + index * 40]),
        ),
      },
    ]),
  );
  const layout = await layoutRelationships(graph, sizes);
  const palette = schemaStyles(graph.tables.map((table) => table.schema));
  const nodes = diagramNodes(graph, layout, palette);
  const edges = diagramEdges(graph, layout);
  const salesId = schemaId(graph.tables[0].schema);

  // Schema groups must precede tables, whose coordinates are local to the group.
  for (const table of graph.tables) {
    const node = nodes.find((node) => node.id === table.id)!;
    const groupIndex = nodes.findIndex((group) => group.id === node.parentId);
    assert.ok(groupIndex < nodes.indexOf(node));
    const group = nodes[groupIndex];
    assert.deepEqual(
      {
        x: node.position.x + group.position.x,
        y: node.position.y + group.position.y,
      },
      layout.positions.get(table.id),
    );
  }

  const movedNodes = nodes.map((node) => {
    const offset =
      node.id === salesId
        ? { x: 80, y: 120 }
        : node.id === "customers"
          ? { x: 40, y: -50 }
          : { x: 0, y: 0 };
    return {
      ...node,
      position: {
        x: node.position.x + offset.x,
        y: node.position.y + offset.y,
      },
    };
  });
  const prepared = prepareRerouting(graph, movedNodes, edges, sizes);
  const routing = await optimizeRoutes(prepared.requests, prepared.obstacles);
  for (const request of prepared.requests)
    assert.ok(
      validRoute(request, routing.routes.get(request.id)!, prepared.obstacles),
    );
  const rerouted = applyRoutes(edges, prepared.sides, routing.routes);
  assert.equal(rerouted.length, 3);
  const originalEdges = new Map(edges.map((edge) => [edge.id, edge]));
  for (const edge of rerouted) {
    const source = prepared.obstacles.find((box) => box.id === edge.source)!;
    const target = prepared.obstacles.find((box) => box.id === edge.target)!;
    const [sourceType, sourceColumn, sourceSide] = JSON.parse(
      edge.sourceHandle!,
    );
    const [targetType, targetColumn, targetSide] = JSON.parse(
      edge.targetHandle!,
    );
    assert.equal(sourceType, "source");
    assert.equal(targetType, "target");
    assert.deepEqual(edge.data?.route?.[0], {
      x: source.x + (sourceSide === "right" ? source.width : 0),
      y: source.y + source.ports[sourceColumn],
    });
    assert.deepEqual(edge.data?.route?.at(-1), {
      x: target.x + (targetSide === "right" ? target.width : 0),
      y: target.y + target.ports[targetColumn],
    });
    assert.deepEqual(
      edge.data?.columns,
      originalEdges.get(edge.id)?.data?.columns,
    );
    if (edge.source === edge.target)
      assert.deepEqual([sourceSide, targetSide], ["right", "right"]);
  }

  const highlighted = displayedEdges(
    rerouted,
    new Map(graph.tables.map((table) => [table.id, table.schema])),
    palette,
    graph.relationships[0].id,
  );
  assert.equal(
    highlighted.filter((edge) => edge.className === "relationship-highlight")
      .length,
    2,
  );
  assert.equal(
    highlighted.find((edge) => edge.data?.relationshipId === "self")?.style
      ?.opacity,
    0.14,
  );
  for (const edge of highlighted) {
    assert.equal(
      edge.style?.stroke,
      palette.get(graph.tables[0].schema)?.color,
    );
    assert.equal(
      edge.style?.strokeDasharray,
      palette.get(graph.tables[0].schema)?.dashArray,
    );
  }
});
