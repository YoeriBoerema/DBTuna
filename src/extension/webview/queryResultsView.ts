import * as vscode from "vscode";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { QueryResultsEvent } from "../../../packages/plan-core/src/queryResults";

const messageSchema = z
  .object({ type: z.enum(["READY", "CANCEL", "CLEAR"]) })
  .strict();
export class QueryResultsView
  implements vscode.WebviewViewProvider, vscode.Disposable
{
  private view?: vscode.WebviewView;
  private state?: QueryResultsEvent;
  constructor(
    private context: vscode.ExtensionContext,
    private cancel: (requestId: string) => void,
  ) {}
  resolveWebviewView(view: vscode.WebviewView) {
    this.view = view;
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
      if (message.data.type === "READY") this.post();
      if (message.data.type === "CANCEL" && this.state?.status === "running")
        this.cancel(this.state.requestId);
      if (message.data.type === "CLEAR") this.clear();
    });
    view.onDidDispose(() => {
      subscription.dispose();
      if (this.view === view) this.view = undefined;
    });
  }
  update(event: QueryResultsEvent) {
    if (
      event.status !== "running" &&
      this.state?.status === "running" &&
      event.requestId !== this.state.requestId
    )
      return;
    this.state = event;
    void vscode.commands
      .executeCommand("dbtuna.queryResults.focus", { preserveFocus: true })
      .then(undefined, () => {});
    this.post();
  }
  clear() {
    if (this.state?.status === "running") return;
    this.state = undefined;
    this.post();
  }
  private post() {
    void this.view?.webview.postMessage({
      type: "QUERY_RESULTS",
      payload: this.state ?? null,
    });
  }
  dispose() {
    this.state = undefined;
    this.view = undefined;
  }
}
