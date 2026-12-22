import { resultData, delimited } from "../services/resultData";
import * as vscode from "vscode";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { QueryResultsEvent } from "../../../packages/plan-core/src/queryResults";

const messageSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("FETCH"),
      requestId: z.string().max(100),
      token: z.number().int().nonnegative(),
      offset: z.number().int().min(0).max(100000),
      filter: z.string().max(1000).default(""),
      column: z.number().int().min(0).max(199).optional(),
      descending: z.boolean().default(false),
    })
    .strict(),
  z
    .object({
      type: z.literal("CELL"),
      requestId: z.string().max(100),
      row: z.number().int().min(0).max(99999),
      column: z.number().int().min(0).max(199),
    })
    .strict(),
  z
    .object({
      type: z.literal("COPY"),
      requestId: z.string().max(100),
      rows: z.array(z.number().int().min(0).max(99999)).max(100000),
      columns: z.array(z.number().int().min(0).max(199)).max(200),
      headers: z.boolean(),
    })
    .strict(),
  z
    .object({
      type: z.literal("EXPORT"),
      requestId: z.string().max(100),
      format: z.enum(["csv", "json"]),
      selection: z
        .object({
          rows: z.array(z.number().int().min(0).max(99999)).max(100000),
          columns: z.array(z.number().int().min(0).max(199)).min(1).max(200),
          headers: z.boolean(),
        })
        .strict()
        .optional(),
      filter: z.string().max(1000).default(""),
      column: z.number().int().min(0).max(199).optional(),
      descending: z.boolean().default(false),
    })
    .strict(),
  z.object({ type: z.enum(["READY", "CANCEL", "CLEAR"]) }).strict(),
  z
    .object({ type: z.literal("PLAN"), requestId: z.string().max(100) })
    .strict(),
]);
export const RESULT_TABS = 20;
export const resultViewId = (slot: number) =>
  slot === 0 ? "dbtuna.queryResults" : "dbtuna.queryResults" + (slot + 1);
type ResultTab = {
  event?: QueryResultsEvent;
  view?: vscode.WebviewView;
  order: number;
  setIndex?: number;
};
export class QueryResultsView implements vscode.Disposable {
  private tabs: ResultTab[] = Array.from({ length: RESULT_TABS }, () => ({
    order: 0,
  }));
  private retired = new Set<string>();
  private clock = 0;
  private closedSets = new Set<string>();
  private runKey?: string;
  private retiredRuns = new Set<string>();
  private queue: Promise<void> = Promise.resolve();
  private disposed = false;
  private exporting = false;
  private registrations: vscode.Disposable[];
  constructor(
    private context: vscode.ExtensionContext,
    private cancel: (requestId: string) => void,
    private plan: (planId: string, requestId: string) => void = () => {},
    private forgetPlan: (requestId: string) => void = () => {},
  ) {
    this.registrations = this.tabs.flatMap((_tab, slot) => [
      vscode.window.registerWebviewViewProvider(resultViewId(slot), {
        resolveWebviewView: (view) => this.resolve(slot, view),
      }),
      vscode.commands.registerCommand(
        "dbtuna.closeQueryResult" + (slot + 1),
        () => this.enqueue(() => this.close(slot)),
      ),
    ]);
  }
  private resolve(slot: number, view: vscode.WebviewView) {
    const tab = this.tabs[slot];
    tab.view = view;
    const root = vscode.Uri.joinPath(this.context.extensionUri, "dist");
    view.webview.options = { enableScripts: true, localResourceRoots: [root] };
    const script = view.webview.asWebviewUri(
      vscode.Uri.joinPath(root, "results.js"),
    );
    const style = view.webview.asWebviewUri(
      vscode.Uri.joinPath(root, "results.css"),
    );
    const nonce = randomBytes(24).toString("base64");
    view.webview.html = `<!doctype html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src ${view.webview.cspSource};"><link rel="stylesheet" href="${style}"><title>Query Results</title></head><body><div id="root"></div><script nonce="${nonce}" src="${script}"></script></body></html>`;
    const subscription = view.webview.onDidReceiveMessage((input: unknown) => {
      const message = messageSchema.safeParse(input);
      if (!message.success) return;
      if (message.data.type === "READY") this.post(tab);
      if (["FETCH", "CELL", "COPY", "EXPORT"].includes(message.data.type))
        void this.dataAction(tab, message.data).catch((error) => {
          void tab.view?.webview.postMessage({
            type: "ACTION_ERROR",
            requestId: tab.event?.requestId,
            error:
              error instanceof Error ? error.message : "Result action failed.",
          });
        });
      if (message.data.type === "CLEAR")
        void this.enqueue(() => this.close(slot));
      if (message.data.type === "CANCEL") {
        const active = this.tabs.find(
          (item) => item.event?.status === "running",
        );
        if (active?.event) this.cancel(active.event.requestId);
      }
      if (
        message.data.type === "PLAN" &&
        message.data.requestId === tab.event?.requestId &&
        tab.event.planId
      )
        this.plan(tab.event.planId, tab.event.requestId);
    });
    view.onDidDispose(() => {
      subscription.dispose();
      if (tab.view === view) tab.view = undefined;
    });
    this.post(tab);
  }
  private async dataAction(
    tab: ResultTab,
    message: z.infer<typeof messageSchema>,
  ) {
    if (
      !("requestId" in message) ||
      message.requestId !== tab.event?.requestId ||
      tab.event.status !== "complete"
    )
      return;
    const set = tab.event.results.sets[0];
    const id = set?.dataId;
    const stored = id ? resultData.get(id) : undefined;
    if (!id || !stored)
      throw Error("The retained dataset is unavailable. Run the query again.");
    const send = (type: string, payload: unknown) => {
      void tab.view?.webview.postMessage({
        type,
        requestId: message.requestId,
        payload,
      });
    };
    if (
      (message.type === "FETCH" || message.type === "EXPORT") &&
      message.column !== undefined &&
      message.column >= stored.columns.length
    )
      return;
    if (message.type === "FETCH") {
      send("PAGE", {
        ...resultData.page(
          id,
          message.offset,
          message.filter,
          message.column,
          message.descending,
        ),
        offset: message.offset,
        token: message.token,
      });
      return;
    }
    if (message.type === "CELL") {
      const value = stored.rows[message.row]?.[message.column];
      if (value === undefined) return;
      send("CELL_VALUE", {
        value,
        kind: stored.types[message.column] || "text",
        truncated: stored.clipped.has(message.row + ":" + message.column),
      });
      return;
    }
    if (message.type === "COPY") {
      const columns = message.columns.filter(
        (index) => index < stored.columns.length,
      );
      const rows = message.rows
        .filter((index) => index < stored.rows.length)
        .map((index) => columns.map((col) => stored.rows[index][col]));
      const text = message.headers
        ? delimited(
            columns.map((col) => stored.columns[col]),
            rows,
            "\t",
          )
        : rows
            .map((row) =>
              row
                .map((cell) =>
                  (cell ?? "NULL").replaceAll("\t", " ").replaceAll("\n", " "),
                )
                .join("\t"),
            )
            .join("\r\n");
      if (Buffer.byteLength(text) > 4 * 1024 * 1024)
        throw Error(
          "Selection exceeds the 4 MiB clipboard limit. Export the dataset instead.",
        );
      await vscode.env.clipboard.writeText(text);
      return;
    }
    if (message.type === "EXPORT") {
      if (this.exporting) throw Error("Another result export is already open.");
      this.exporting = true;
      try {
        const indices =
          message.selection?.rows ??
          resultData.indices(
            id,
            message.filter,
            message.column,
            message.descending,
          );
        const columns =
          message.selection?.columns ??
          stored.columns.map((_column, index) => index);
        if (
          new Set(columns).size !== columns.length ||
          new Set(indices).size !== indices.length ||
          columns.some((index) => index >= stored.columns.length) ||
          indices.some((index) => index >= stored.rows.length)
        )
          return;
        const names = columns.map((index) => stored.columns[index]);
        const types = columns.map((index) => stored.types[index]);
        const rows = indices.map((index) =>
          columns.map((col) => stored.rows[index][col]),
        );
        const content =
          message.format === "csv"
            ? delimited(names, rows, ",", message.selection?.headers ?? true)
            : JSON.stringify(
                { columns: names, columnTypes: types, rows },
                null,
                2,
              );
        const uri = await vscode.window.showSaveDialog({
          defaultUri: vscode.Uri.file("dbtuna-results." + message.format),
          filters:
            message.format === "csv" ? { CSV: ["csv"] } : { JSON: ["json"] },
        });
        if (
          uri &&
          tab.event?.status === "complete" &&
          tab.event.results.sets[0]?.dataId === id
        )
          await vscode.workspace.fs.writeFile(uri, Buffer.from(content));
      } finally {
        this.exporting = false;
      }
    }
  }
  private release(tab: ResultTab) {
    if (tab.event?.status === "complete")
      for (const set of tab.event.results.sets)
        if (set.dataId) resultData.drop(set.dataId);
  }
  private enqueue(action: () => Promise<void>) {
    this.queue = this.queue
      .then(async () => {
        if (!this.disposed) await action();
      })
      .catch(() => {});
    return this.queue;
  }
  update(event: QueryResultsEvent) {
    return this.enqueue(() => this.apply(event));
  }
  private async resetRun(key: string) {
    if (this.runKey) this.retiredRuns.add(this.runKey);
    while (this.retiredRuns.size > 100)
      this.retiredRuns.delete(this.retiredRuns.values().next().value!);
    for (const tab of this.tabs) {
      if (tab.event) this.retire(tab.event.requestId);
      this.release(tab);
      tab.event = undefined;
      tab.setIndex = undefined;
      this.post(tab);
    }
    this.clock = 0;
    this.closedSets.clear();
    await Promise.all(
      this.tabs.map((_tab, slot) => this.visibility(slot, false)),
    );
    this.runKey = key;
  }
  private async visibility(slot: number, visible: boolean, finished = false) {
    await Promise.all([
      vscode.commands.executeCommand(
        "setContext",
        "dbtuna.result" + (slot + 1),
        visible,
      ),
      vscode.commands.executeCommand(
        "setContext",
        "dbtuna.resultFinished" + (slot + 1),
        finished,
      ),
    ]);
  }
  private async apply(event: QueryResultsEvent) {
    const key = event.batchId || event.requestId;
    if (this.retired.has(event.requestId) || this.retiredRuns.has(key)) return;
    if (key !== this.runKey) await this.resetRun(key);
    if (this.disposed || event.status === "pending") return;
    if (event.status === "complete" && event.results.sets.length) {
      for (const [index, set] of event.results.sets.entries()) {
        await this.applyTab(
          { ...event, results: { ...event.results, sets: [set] } },
          index,
        );
      }
    } else await this.applyTab(event);
  }
  private async applyTab(event: QueryResultsEvent, setIndex?: number) {
    const key = JSON.stringify([event.requestId, setIndex]);
    if (this.closedSets.has(key)) return;
    let slot = this.tabs.findIndex(
      (tab) =>
        tab.event?.requestId === event.requestId && tab.setIndex === setIndex,
    );
    if (slot < 0 && setIndex === 0)
      slot = this.tabs.findIndex(
        (tab) =>
          tab.event?.requestId === event.requestId &&
          tab.setIndex === undefined,
      );
    const fresh = slot < 0;
    if (fresh) {
      slot = this.tabs.findIndex((tab) => !tab.event);
      // A completed dataset takes precedence over a queued placeholder.
      if (slot < 0)
        slot = this.tabs.findIndex(
          (tab) =>
            tab.event?.status === "pending" &&
            tab.event.requestId !== event.requestId,
        );
      if (slot < 0) {
        const finished = this.tabs
          .map((tab, index) => ({ tab, index }))
          .filter(
            ({ tab }) =>
              tab.event?.status !== "running" &&
              tab.event?.status !== "pending",
          )
          .sort((a, b) => a.tab.order - b.tab.order);
        if (!finished.length) return;
        slot = finished[0].index;
        if (event.status === "complete") {
          event = {
            ...event,
            results: {
              ...event.results,
              notice: [
                event.results.notice,
                "The 20-result tab limit was reached. An older result was closed.",
              ]
                .filter(Boolean)
                .join(" "),
            },
          };
        }
        this.release(this.tabs[slot]);
        this.closedSets.add(
          JSON.stringify([
            this.tabs[slot].event!.requestId,
            this.tabs[slot].setIndex,
          ]),
        );
        if (
          !this.tabs.some(
            (tab, index) =>
              index !== slot &&
              tab.event?.requestId === this.tabs[slot].event!.requestId,
          )
        )
          this.retire(this.tabs[slot].event!.requestId);
      }
      this.tabs[slot].order = ++this.clock;
    }
    const tab = this.tabs[slot];
    tab.event = event;
    tab.setIndex = setIndex;
    await this.visibility(
      slot,
      true,
      event.status !== "running" && event.status !== "pending",
    );
    if (this.disposed) return;
    if (event.status === "running" || (fresh && event.status !== "pending"))
      await vscode.commands.executeCommand(resultViewId(slot) + ".focus", {
        preserveFocus: true,
      });
    this.post(tab);
  }
  private retire(id: string) {
    this.forgetPlan(id);
    this.retired.add(id);
    while (this.retired.size > 100)
      this.retired.delete(this.retired.values().next().value!);
  }
  private async close(slot: number) {
    const tab = this.tabs[slot];
    if (tab.event?.status === "pending" || tab.event?.status === "running")
      return;
    if (tab.event) {
      this.closedSets.add(JSON.stringify([tab.event.requestId, tab.setIndex]));
      if (
        !this.tabs.some(
          (other, index) =>
            index !== slot && other.event?.requestId === tab.event!.requestId,
        )
      )
        this.retire(tab.event.requestId);
    }
    this.release(tab);
    tab.setIndex = undefined;
    tab.event = undefined;
    this.post(tab);
    await this.visibility(slot, false);
  }
  clear() {
    return this.enqueue(async () => {
      for (let slot = 0; slot < this.tabs.length; slot++)
        await this.close(slot);
    });
  }

  private post(tab: ResultTab) {
    void tab.view?.webview.postMessage({
      type: "QUERY_RESULTS",
      payload: tab.event ? [tab.event] : [],
    });
  }
  dispose() {
    this.disposed = true;
    for (const registration of this.registrations) registration.dispose();
    this.tabs.forEach((tab, slot) => {
      if (tab.event) this.forgetPlan(tab.event.requestId);
      this.release(tab);
      tab.event = undefined;
      tab.view = undefined;
      void vscode.commands.executeCommand(
        "setContext",
        "dbtuna.result" + (slot + 1),
        false,
      );
    });
  }
}
