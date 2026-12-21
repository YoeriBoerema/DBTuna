import type {
  ExecutionResult,
  ExtensionToWebview,
} from "../../../src/extension/webview/messages";
const executions = new Map<string, ExecutionResult>();
window.addEventListener(
  "message",
  (event: MessageEvent<ExtensionToWebview>) => {
    const message = event.data;
    if (message.type === "PLAN_LOADED" || message.type === "BATCH_LOADED") {
      const ids =
        message.type === "PLAN_LOADED"
          ? [message.payload.id]
          : message.payload.items.flatMap((item) =>
              item.plan ? [item.plan.id] : [],
            );
      for (const id of executions.keys())
        if (!ids.includes(id)) executions.delete(id);
    }
    if (message.type !== "EXECUTION_RESULT") return;
    if (message.status === "running" && message.hostInitiated)
      executions.set(message.planId, message);
    else if (executions.get(message.planId)?.requestId === message.requestId)
      executions.set(message.planId, message);
  },
);
export const hostExecution = (planId: string) => executions.get(planId);
export const forgetHostExecution = (planId: string) =>
  executions.delete(planId);
