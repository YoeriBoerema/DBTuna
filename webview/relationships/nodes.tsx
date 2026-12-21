import React from "react";
import { Handle, Position, type NodeProps, type Node } from "@xyflow/react";
import type { DiagramTable } from "../../src/extension/metadata/relationshipGraph";
import { handleId } from "./layout";

function Table({ data }: NodeProps<Node<{ table: DiagramTable }>>) {
  const table = data.table;
  return (
    <article className={table.external ? "table external" : "table"}>
      <small>
        {table.schema}
        {table.external ? " · referenced table" : ""}
      </small>
      <strong>{table.name}</strong>
      <div className="columns">
        {table.columns.length ? (
          table.columns.map((column) => (
            <div className="column-row" key={column} data-column={column}>
              {(["left", "right"] as const).flatMap((side) =>
                (["source", "target"] as const).map((type) => (
                  <Handle
                    key={`${type}-${side}`}
                    id={handleId(type, column, side)}
                    type={type}
                    position={side === "left" ? Position.Left : Position.Right}
                  />
                )),
              )}
              <span>{column}</span>
            </div>
          ))
        ) : (
          <em>No foreign-key columns</em>
        )}
      </div>
    </article>
  );
}

function Schema({ data }: NodeProps<Node<{ label: string; pattern: string }>>) {
  return (
    <div className="schema-label">
      <svg
        className="schema-line-sample"
        width="40"
        height="14"
        viewBox="0 0 40 14"
        aria-hidden="true"
      >
        <line
          x1="2"
          y1="7"
          x2="38"
          y2="7"
          stroke="currentColor"
          strokeWidth="3"
          strokeLinecap="round"
          strokeDasharray={data.pattern}
        />
      </svg>
      {data.label}
    </div>
  );
}

export const nodeTypes = { table: Table, schema: Schema };
