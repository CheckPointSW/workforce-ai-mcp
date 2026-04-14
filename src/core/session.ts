/**
 * CloudInfra JWT session management.
 *
 * Handles login via /auth/external, token storage, and automatic refresh
 * before expiry.
 */

import { CI_AUTH_PATH, KEEP_ALIVE_GRACE_SECONDS } from './consts.js';

export class SessionManager {
  private jwtToken: string = '';
  private tokenExpiresIn: number = 0;
  private refreshTimer: ReturnType<typeof setTimeout> | undefined;
  private gateway: string = '';
  private apiBaseOverride: string = '';
  private clientId: string = '';
  private accessKey: string = '';

  /**
   * The gateway base URL (protocol + host only).
   * API calls are proxied through this gateway.
   */
  public get baseUrl(): string {
    return this.apiBaseOverride || this.gateway;
  }

  /** Current JWT token. */
  public get authToken(): string {
    if (!this.jwtToken) {
      throw new Error('JWT token is not set. Please connect first.');
    }
    return this.jwtToken;
  }

  /** Connect and obtain initial JWT token. */
  async connect(gateway: string, clientId: string, accessKey: string, apiBaseOverride?: string): Promise<void> {
    // Normalize gateway to protocol + host only
    try {
      const url = new URL(gateway);
      this.gateway = url.origin;
    } catch {
      this.gateway = gateway;
    }
    this.clientId = clientId;
    this.accessKey = accessKey;

    if (apiBaseOverride) {
      try {
        this.apiBaseOverride = new URL(apiBaseOverride).origin;
      } catch {
        this.apiBaseOverride = apiBaseOverride;
      }
      console.error(`[auth] API base overridden to ${this.apiBaseOverride}`);
    }

    await this.performLogin();
    this.scheduleRefresh();
    console.error(`[auth] Connected to ${this.gateway}, token expires in ${this.tokenExpiresIn}s`);
  }

  /** Disconnect and clear token. */
  disconnect(): void {
    this.jwtToken = '';
    this.tokenExpiresIn = 0;
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
      this.refreshTimer = undefined;
    }
    console.error('[auth] Disconnected');
  }

  private async performLogin(): Promise<void> {
    const authUrl = `${this.gateway}${CI_AUTH_PATH}`;
    const response = await fetch(authUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientId: this.clientId, accessKey: this.accessKey }),
    });

    const body = (await response.json()) as any;

    if (!response.ok || !body.success) {
      throw new Error(`CI login failed (${response.status}): ${JSON.stringify(body)}`);
    }

    this.jwtToken = body.data.token;
    this.tokenExpiresIn = body.data.expiresIn ?? 1800;
  }

  private scheduleRefresh(): void {
    const delaySeconds = Math.max(this.tokenExpiresIn - KEEP_ALIVE_GRACE_SECONDS, 1);
    this.refreshTimer = setTimeout(async () => {
      try {
        console.error('[auth] Refreshing token...');
        await this.performLogin();
        this.scheduleRefresh();
        console.error(`[auth] Token refreshed, expires in ${this.tokenExpiresIn}s`);
      } catch (err) {
        console.error(`[auth] Token refresh failed: ${err}`);
      }
    }, delaySeconds * 1000);
    // Don't keep the process alive just for token refresh
    this.refreshTimer.unref();
  }
}

/** Shared singleton session manager instance */
export const sessionManager = new SessionManager();
