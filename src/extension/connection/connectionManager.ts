import * as vscode from "vscode";
import { clientConfig, withClient } from "./postgresClient";
import { testSqlServer } from "./sqlServerClient";
import { withMysql, mysqlRows } from "./mysqlClient";
import { testOracle } from "./oracleClient";
import { UserFacingError } from "../../../packages/plan-core/src/errors";
import type { Profile } from "./profile";
import { ProfileRepository } from "./profileRepository";
import { configureConnection } from "./connectionWizard";
export class ConnectionManager {
  private repository: ProfileRepository;
  private changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;
  constructor(
    context: vscode.ExtensionContext,
    private onSpecialName?: (name: string) => Promise<boolean>,
  ) {
    context.subscriptions.push(this.changed);
    this.repository = new ProfileRepository(
      context.globalState,
      context.secrets,
    );
  }
  initialize() {
    return this.repository.initialize();
  }
  password(profile: Profile) {
    return this.repository.password(profile);
  }
  profiles() {
    return this.repository.profiles();
  }
  async config(profile: Profile) {
    return clientConfig(profile, await this.password(profile));
  }
  async choose() {
    const list = this.profiles();
    const chosen = await vscode.window.showQuickPick(
      [
        ...list.map((p) => ({
          label: p.name,
          description: p.type + " | " + p.host + "/" + p.database,
          id: p.id,
        })),
        { label: "$(add) Add connection", id: "add" },
      ],
      { placeHolder: "Select a database connection" },
    );
    if (!chosen) return;
    const p =
      chosen.id === "add"
        ? await this.edit()
        : list.find((p) => p.id === chosen.id);
    if (p) {
      await this.repository.select(p);
      this.changed.fire();
    }
    return p;
  }

  activeProfile() {
    return this.repository.active();
  }
  async makeActive(node: unknown) {
    const profile = this.fromExplorer(node);
    await this.repository.select(profile);
    this.changed.fire();
  }
  async active() {
    return this.repository.active() || (await this.choose());
  }
  async edit(existing?: Profile) {
    const result = await configureConnection(existing, this.onSpecialName);
    if (!result) return;
    await this.repository.save(result.profile, result.password);
    this.changed.fire();
    return result.profile;
  }
  async manage() {
    const p = await this.choose();
    if (!p) return;
    const action = await vscode.window.showQuickPick([
      "Test Connection",
      "Update Connection",
      "Remove Connection",
    ]);
    if (action === "Update Connection") return this.edit(p);
    if (action === "Test Connection") return this.test(p);
    if (action === "Remove Connection") return this.remove(p);
  }
  fromExplorer(node: unknown): Profile {
    if (
      node &&
      typeof node === "object" &&
      "kind" in node &&
      node.kind === "schemas" &&
      "profile" in node
    ) {
      const profile = node.profile;
      if (profile && typeof profile === "object" && "id" in profile) {
        const current = this.profiles().find((item) => item.id === profile.id);
        if (current) return current;
      }
    }
    throw new UserFacingError(
      "This connection is no longer available. Refresh the Database Explorer.",
    );
  }
  async test(profile: Profile) {
    if (!vscode.workspace.isTrusted)
      throw new UserFacingError("Trust the workspace first.");
    if (profile.type === "sqlserver")
      await testSqlServer(profile, await this.password(profile));
    else if (profile.type === "mysql")
      await withMysql(profile, await this.password(profile), undefined, (c) =>
        mysqlRows(c, "SELECT 1"),
      );
    else if (profile.type === "oracle")
      await testOracle(profile, await this.password(profile));
    else
      await withClient(await this.config(profile), async (client) => {
        await client.query("SELECT 1");
      });
    void vscode.window.showInformationMessage("DBTuna: Connection succeeded.");
  }
  async remove(profile: Profile) {
    const confirmed = await vscode.window.showWarningMessage(
      'Remove connection "' + profile.name + '"?',
      {
        modal: true,
        detail:
          "This removes the saved connection and its password from DBTuna.",
      },
      "Remove",
    );
    if (confirmed !== "Remove") return;
    await this.repository.remove(profile);
    this.changed.fire();
  }
}
