// What the commands need from login and the token, behind one interface so tests can replace it.

import { rmSync } from "node:fs";
import { loadConfig, paths as defaultPaths, REQUIRED_SCOPES, saveConfig, type Config, type Paths } from "../config.ts";
import type { UserInfo } from "../tidal/types.ts";
import { finishLogin, runLogin, type LoginIO } from "./login.ts";
import { TokenStore, type TokenFile } from "./token-store.ts";

export interface Auth {
  /** The config file, or the shared app. Throws CONFIG_MISSING for a broken file. */
  config(): Config;
  /** Switches to the user's own app (a client ID) or back to the shared app (undefined), and logs out. */
  useApp(clientId: string | undefined): void;
  token(): TokenFile | undefined;
  getAccessToken(force?: boolean): Promise<string>;
  login(io: LoginIO): Promise<TokenFile>;
  finish(address: string): Promise<TokenFile>;
  saveUser(u: UserInfo): void;
  requireScopes(scopes: string[]): void;
  logout(): void;
}

export class RealAuth implements Auth {
  private readonly p: Paths;
  private store: TokenStore | undefined;

  constructor(p: Paths = defaultPaths()) {
    this.p = p;
  }

  config(): Config {
    return loadConfig(this.p);
  }

  useApp(clientId: string | undefined): void {
    this.logout();
    saveConfig(this.p, clientId);
    this.store = undefined;
  }

  private tokens(): TokenStore {
    this.store ??= new TokenStore(this.config(), this.p);
    return this.store;
  }

  token(): TokenFile | undefined {
    return this.tokens().read();
  }

  getAccessToken(force = false): Promise<string> {
    return this.tokens().getAccessToken(force);
  }

  login(io: LoginIO): Promise<TokenFile> {
    return runLogin(this.config(), this.p, this.tokens(), io);
  }

  finish(address: string): Promise<TokenFile> {
    return finishLogin(this.config(), this.p, this.tokens(), address);
  }

  saveUser(u: UserInfo): void {
    const t = this.tokens().read();
    if (t) this.tokens().write({ ...t, userId: u.id, country: u.country });
  }

  requireScopes(scopes: string[] = REQUIRED_SCOPES): void {
    this.tokens().requireScopes(scopes);
  }

  logout(): void {
    rmSync(this.p.tokenFile, { force: true });
    rmSync(this.p.pendingLoginFile, { force: true });
  }
}
