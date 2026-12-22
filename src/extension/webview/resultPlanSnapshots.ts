import * as vscode from "vscode";
import type { QueryPlan } from "../../../packages/plan-core/src/types";
import type { QueryResultsEvent } from "../../../packages/plan-core/src/queryResults";
import { PanelManager } from "./panelManager";

// Snapshots belong to retained result executions, never to live SQL bindings.
export class ResultPlanSnapshots implements vscode.Disposable {
  private entries = new Map<
    string,
    { planId: string; plan: QueryPlan; viewer?: PanelManager }
  >();
  constructor(
    private context: vscode.ExtensionContext,
    private lookup: (
      planId: string,
      requestId: string,
    ) => QueryPlan | undefined,
  ) {}
  capture(event: QueryResultsEvent) {
    if (
      event.status !== "complete" ||
      !event.planId ||
      this.entries.has(event.requestId)
    )
      return;
    const source = this.lookup(event.planId, event.requestId);
    if (!source) return;
    const plan = structuredClone(source);
    plan.application.executionAvailable = false;
    plan.application.executionUnavailableReason =
      "Retained plan for inspection. Run the SQL from the editor to execute it.";
    this.entries.set(event.requestId, { planId: event.planId, plan });
    // The results UI retains at most 20 native tabs. Bound snapshots too.
    while (this.entries.size > 20)
      this.forget(this.entries.keys().next().value!);
  }
  open(planId: string, requestId: string) {
    const entry = this.entries.get(requestId);
    if (!entry || entry.planId !== planId) return;
    entry.viewer ??= new PanelManager(
      this.context,
      () => {},
      () => {},
      true,
    );
    if (!entry.viewer.isOpen)
      entry.viewer.show(entry.plan, vscode.ViewColumn.Active);
    entry.viewer.focusPlan(entry.plan.id);
  }
  forget(requestId: string) {
    const entry = this.entries.get(requestId);
    entry?.viewer?.dispose();
    this.entries.delete(requestId);
  }
  dispose() {
    for (const id of this.entries.keys()) this.forget(id);
  }
}
