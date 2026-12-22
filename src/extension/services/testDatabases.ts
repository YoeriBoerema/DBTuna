import * as vscode from "vscode";
import { access, readFile } from "node:fs/promises";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { UserFacingError } from "../../../packages/plan-core/src/errors";

type DatabaseAction = "up" | "run" | "down";
const script = "test/integration/deployed-databases.mjs";
const titles: Record<DatabaseAction, string> = {
  up: "Starting test databases",
  run: "Running tests on test databases",
  down: "Stopping and removing test databases",
};

async function isCheckout(path: string): Promise<boolean> {
  try {
    const manifest = JSON.parse(
      await readFile(join(path, "package.json"), "utf8"),
    );
    if (manifest.name !== "dbtuna" || !manifest.scripts?.["test:databases:up"])
      return false;
    await access(join(path, script));
    return true;
  } catch {
    return false;
  }
}

export class TestDatabases implements vscode.Disposable {
  private readonly output = vscode.window.createOutputChannel(
    "DBTuna Test Databases",
  );
  private busy = false;
  private selectedRoot?: string;

  private async checkout(): Promise<string | undefined> {
    const folders = (vscode.workspace.workspaceFolders ?? []).filter(
      (folder) => folder.uri.scheme === "file",
    );
    const checked = await Promise.all(
      folders.map(async (folder) => ({
        folder,
        valid: await isCheckout(folder.uri.fsPath),
      })),
    );
    const candidates = checked
      .filter((item) => item.valid)
      .map((item) => item.folder);
    if (candidates.length === 1) return candidates[0].uri.fsPath;
    if (candidates.length > 1) {
      const selected = await vscode.window.showQuickPick(
        candidates.map((folder) => ({
          label: folder.name,
          description: folder.uri.fsPath,
          root: folder.uri.fsPath,
        })),
        {
          placeHolder:
            "Choose the DBTuna checkout whose test databases you want to manage",
        },
      );
      return selected?.root;
    }
    if (this.selectedRoot && (await isCheckout(this.selectedRoot)))
      return this.selectedRoot;
    const chosen = await vscode.window.showOpenDialog({
      canSelectFiles: false,
      canSelectFolders: true,
      canSelectMany: false,
      openLabel: "Select DBTuna checkout",
      title: "Select the DBTuna source checkout for test databases",
    });
    if (!chosen?.length) return;
    if (chosen[0].scheme !== "file" || !(await isCheckout(chosen[0].fsPath)))
      throw new UserFacingError(
        "Select the DBTuna repository root containing its package.json and test database scripts.",
      );
    this.selectedRoot = chosen[0].fsPath;
    return this.selectedRoot;
  }

  async manage(action: DatabaseAction) {
    if (!vscode.workspace.isTrusted)
      throw new UserFacingError(
        "Trust this workspace before managing test databases.",
      );
    if (this.busy)
      throw new UserFacingError(
        "A test database operation is already running. Wait for it to finish.",
      );
    this.busy = true;
    try {
      const root = await this.checkout();
      if (!root) return;
      if (
        action === "down" &&
        (await vscode.window.showWarningMessage(
          "Stop and remove this checkout’s test databases?",
          {
            modal: true,
            detail:
              "This removes its managed PostgreSQL, SQL Server, Oracle and MySQL containers and their test data. Ownership checks protect unrelated containers.",
          },
          "Stop and Remove",
        )) !== "Stop and Remove"
      )
        return;
      if (action === "run" || action === "up") {
        try {
          await access(join(root, "node_modules/tsx/package.json"));
        } catch {
          throw new UserFacingError(
            "Install this checkout’s dependencies with pnpm install --frozen-lockfile before starting or testing databases. Startup loads the sample tables.",
          );
        }
      }
      this.output.show(true);
      this.output.appendLine(`\n${titles[action]} · ${root}`);
      // Use VS Code's Node runtime and an argument array, without a shell or
      // package manager. The original CLI keeps ownership checks and recovery.
      await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: `DBTuna: ${titles[action]}`,
          cancellable: false,
        },
        () =>
          new Promise<void>((resolve, reject) => {
            const child = spawn(
              process.execPath,
              [join(root, script), action],
              {
                cwd: root,
                windowsHide: true,
                shell: false,
                stdio: ["ignore", "pipe", "pipe"],
                env: {
                  ...process.env,
                  ELECTRON_RUN_AS_NODE: "1",
                  DBTUNA_UPDATE_POSTGRES_FIXTURES: "0",
                },
              },
            );
            child.stdout.on("data", (chunk: Buffer) =>
              this.output.append(chunk.toString("utf8")),
            );
            child.stderr.on("data", (chunk: Buffer) =>
              this.output.append(chunk.toString("utf8")),
            );
            child.once("error", () =>
              reject(
                new UserFacingError(
                  "Could not start the test database runner. See DBTuna Test Databases in Output.",
                ),
              ),
            );
            child.once("close", (code) =>
              code === 0
                ? resolve()
                : reject(
                    new UserFacingError(
                      "The test database operation failed. See DBTuna Test Databases in Output for details; deployment state is retained when recovery is needed.",
                    ),
                  ),
            );
          }),
      );
      void vscode.window.showInformationMessage(
        action === "up"
          ? "DBTuna: Test databases and sample data are ready and will remain running."
          : action === "down"
            ? "DBTuna: Managed test databases have been removed."
            : "DBTuna: All deployed database tests passed.",
      );
    } finally {
      this.busy = false;
    }
  }

  // A lifecycle child owns its own cleanup. Do not kill it midway through a
  // deployment when an extension host reloads; the CLI lock/state track it.
  dispose() {
    this.output.dispose();
  }
}
