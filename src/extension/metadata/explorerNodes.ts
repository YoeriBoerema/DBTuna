import type { Profile } from "../connection/profile";
import type { MetadataEntry, MetadataKind, MetadataScope } from "./catalog";

export interface ExplorerNode {
  id: string;
  label: string;
  profile?: Profile;
  kind?: MetadataKind;
  scope: MetadataScope;
  detail?: string;
  leaf?: boolean;
  table?: boolean;
}

const tableFolders: [MetadataKind, string][] = [
  ["columns", "Columns"],
  ["primaryKeys", "Primary keys"],
  ["foreignKeys", "Foreign keys"],
  ["uniqueKeys", "Unique constraints"],
  ["indexes", "Indexes"],
];

export function noticeNode(id: string, label: string): ExplorerNode {
  return { id, label, scope: {}, leaf: true };
}

export function connectionNodes(profiles: Profile[]): ExplorerNode[] {
  if (!profiles.length)
    return [noticeNode("empty", "Add a connection to browse metadata")];
  return profiles.map((profile) => ({
    id: JSON.stringify([profile.id]),
    label: profile.name,
    detail: `${profile.type} · ${profile.database}`,
    profile,
    kind: "schemas",
    scope: {},
  }));
}

export function folderNodes(
  node: ExplorerNode,
  profile: Profile,
): ExplorerNode[] {
  return tableFolders.map(([kind, label]) => ({
    ...node,
    id: JSON.stringify([profile.id, node.scope.schema, node.scope.table, kind]),
    label,
    kind,
    table: false,
    detail: undefined,
  }));
}

export function metadataNodes(
  node: ExplorerNode,
  entries: MetadataEntry[],
): ExplorerNode[] {
  if (!entries.length)
    return [
      noticeNode(
        node.id + ":empty",
        "No visible objects (permissions may limit results)",
      ),
    ];
  const schema = node.kind === "schemas";
  const table = node.kind === "tables";
  return entries.map((entry) => ({
    id: JSON.stringify([node.id, entry.name]),
    label: entry.name,
    detail: entry.detail,
    profile: node.profile,
    scope: schema
      ? { schema: entry.name }
      : table
        ? { ...node.scope, table: entry.name }
        : node.scope,
    kind: schema ? "tables" : undefined,
    table,
    leaf: !schema && !table,
  }));
}
