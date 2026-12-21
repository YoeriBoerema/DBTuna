import * as vscode from "vscode";
import type { ConnectionManager } from "../connection/connectionManager";
import type { Profile } from "../connection/profile";
import { readMetadata } from "./readMetadata";
import { MetadataLimitError } from "./catalog";
import {
  connectionNodes,
  folderNodes,
  metadataNodes,
  noticeNode,
  type ExplorerNode,
} from "./explorerNodes";
export class DatabaseExplorer
  implements vscode.TreeDataProvider<ExplorerNode>, vscode.Disposable
{
  private changed = new vscode.EventEmitter<ExplorerNode | undefined>();
  readonly onDidChangeTreeData = this.changed.event;
  private cache = new Map<string, ExplorerNode[]>();
  private pending = new Map<string, Promise<ExplorerNode[]>>();
  private requests = new Set<AbortController>();
  private generation = 0;
  constructor(
    private connections: Pick<ConnectionManager, "profiles" | "password"> &
      Partial<Pick<ConnectionManager, "activeProfile">>,
    private load: typeof readMetadata = readMetadata,
  ) {}
  refresh() {
    this.generation++;
    for (const request of this.requests) request.abort();
    this.requests.clear();
    this.cache.clear();
    this.pending.clear();
    this.changed.fire(undefined);
  }
  dispose() {
    this.refresh();
    this.changed.dispose();
  }
  getTreeItem(node: ExplorerNode) {
    const item = new vscode.TreeItem(
      node.label,
      node.leaf
        ? vscode.TreeItemCollapsibleState.None
        : vscode.TreeItemCollapsibleState.Collapsed,
    );
    item.id = node.id;
    if (node.profile && node.kind === "schemas")
      item.contextValue = "dbtuna.database";
    if (node.id === "empty")
      item.command = {
        command: "dbtuna.addConnection",
        title: "Add connection",
      };
    const active =
      node.kind === "schemas" &&
      node.profile?.id === this.connections.activeProfile?.()?.id;
    item.description = active
      ? [node.detail, "Active"].filter(Boolean).join(" · ")
      : node.detail;
    item.tooltip = node.detail ? `${node.label}\n${node.detail}` : node.label;
    item.iconPath = new vscode.ThemeIcon(
      node.leaf
        ? "symbol-field"
        : node.table
          ? "table"
          : node.kind === "schemas"
            ? "database"
            : "folder",
    );
    return item;
  }
  async getChildren(node?: ExplorerNode): Promise<ExplorerNode[]> {
    if (!node) return connectionNodes(this.connections.profiles());
    if (node.leaf || !node.profile) return [];
    if (!vscode.workspace.isTrusted)
      return [
        noticeNode(
          node.id + ":trust",
          "Trust the workspace to browse database metadata",
        ),
      ];
    if (node.table) return folderNodes(node, node.profile);
    const key = node.id;
    const cached = this.cache.get(key);
    if (cached) return cached;
    const inflight = this.pending.get(key);
    if (inflight) return inflight;
    const generation = this.generation;
    const request = new AbortController();
    this.requests.add(request);
    const operation = this.loadChildren(
      node,
      node.profile,
      request,
      generation,
    );
    this.pending.set(key, operation);
    return operation;
  }

  private async loadChildren(
    node: ExplorerNode,
    profile: Profile,
    request: AbortController,
    generation: number,
  ): Promise<ExplorerNode[]> {
    try {
      const entries = await this.load(
        profile,
        await this.connections.password(profile),
        node.kind!,
        node.scope,
        request.signal,
      );
      if (generation !== this.generation) return [];
      const children = metadataNodes(node, entries);
      this.cache.set(node.id, children);
      return children;
    } catch (error) {
      if (request.signal.aborted || generation !== this.generation) return [];
      // Driver errors can include connection details. Keep them out of tree labels/logs.
      return [
        noticeNode(
          node.id + ":error",
          error instanceof MetadataLimitError
            ? error.message
            : "Could not read metadata — check connection/permissions, then Refresh",
        ),
      ];
    } finally {
      this.requests.delete(request);
      if (generation === this.generation) this.pending.delete(node.id);
    }
  }
}
