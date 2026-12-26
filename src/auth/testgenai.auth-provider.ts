import * as http from 'http'
import * as https from 'https'
import * as os from 'os'
import * as vscode from 'vscode'
import { ConfigService } from '../services/config.service'

export const TESTGENAI_AUTH_PROVIDER_ID = 'testgenai'

interface StoredVsCodeSession {
    id: string
    backendUrl: string
    accessToken: string
    refreshToken: string
    account: {
        id: string
        label: string
    }
    scopes: string[]
}

interface DeviceCodeResponse {
    device_code: string
    user_code: string
    verification_uri: string
    verification_uri_complete: string
    expires_in: number
    interval: number
}

interface TokenApiResponse {
    access_token: string
    refresh_token: string
    user: {
        id: string
        login: string
        provider: string
    }
    session: {
        id: string
    }
}

function normalizeUrl(url: string): string {
    return url.trim().replace(/\/+$/, '')
}

function secretKey(backendUrl: string): string {
    return `testgenai.auth.session.${normalizeUrl(backendUrl)}`
}

function parseJwtExpMs(token: string): number | null {
    try {
        const parts = token.split('.')
        if (parts.length !== 3) return null
        const payload = JSON.parse(
            Buffer.from(parts[1], 'base64url').toString('utf8')
        ) as { exp?: number }
        return typeof payload.exp === 'number' ? payload.exp * 1000 : null
    } catch {
        return null
    }
}

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms))
}

function postJson<T>(
    fullUrl: string,
    body: Record<string, unknown>,
    bearerToken?: string,
    timeoutMs = 60000
): Promise<{ status: number; data: T }> {
    return new Promise((resolve, reject) => {
        const url = new URL(fullUrl)
        const client = url.protocol === 'https:' ? https : http
        const payload = JSON.stringify(body)

        const req = client.request(
            url,
            {
                method: 'POST',
                timeout: timeoutMs,
                headers: {
                    'Content-Type': 'application/json',
                    'Content-Length': Buffer.byteLength(payload),
                    ...(bearerToken ? { Authorization: `Bearer ${bearerToken}` } : {}),
                },
            },
            (res) => {
                let raw = ''
                res.on('data', (chunk) => {
                    raw += String(chunk)
                })
                res.on('end', () => {
                    try {
                        const parsed = raw ? (JSON.parse(raw) as T) : ({} as T)
                        resolve({ status: res.statusCode || 500, data: parsed })
                    } catch {
                        reject(new Error(`Invalid JSON response (${res.statusCode})`))
                    }
                })
            }
        )

        req.on('error', reject)
        req.on('timeout', () => {
            req.destroy(new Error('Request timed out'))
        })
        req.write(payload)
        req.end()
    })
}

export class TestGenAIAuthProvider
    implements vscode.AuthenticationProvider, vscode.Disposable
{
    private readonly _onDidChangeSessions =
        new vscode.EventEmitter<vscode.AuthenticationProviderAuthenticationSessionsChangeEvent>()
    readonly onDidChangeSessions = this._onDidChangeSessions.event

    constructor(private readonly secrets: vscode.SecretStorage) {}

    dispose(): void {
        this._onDidChangeSessions.dispose()
    }

    async getSessions(
        scopes: readonly string[] = []
    ): Promise<vscode.AuthenticationSession[]> {
        const backendUrl = normalizeUrl(ConfigService.getConfig().backendUrl)
        const stored = await this.readSession(backendUrl)
        if (!stored) {
            return []
        }

        const expMs = parseJwtExpMs(stored.accessToken)
        if (expMs !== null && expMs - Date.now() < 120_000) {
            try {
                const refreshed = await this.refreshStoredSession(stored)
                return [this.toVsCodeSession(refreshed, scopes)]
            } catch {
                await this.secrets.delete(secretKey(backendUrl))
                return []
            }
        }

        return [this.toVsCodeSession(stored, scopes)]
    }

    async createSession(
        scopes: readonly string[]
    ): Promise<vscode.AuthenticationSession> {
        const backendUrl = normalizeUrl(ConfigService.getConfig().backendUrl)
        const codeRes = await postJson<DeviceCodeResponse>(
            `${backendUrl}/auth/device/code`,
            {
                client_type: 'vscode',
                device_label: os.hostname(),
            }
        )

        if (codeRes.status >= 400) {
            throw new Error('Failed to start browser device authorization.')
        }

        const device = codeRes.data
        await vscode.env.openExternal(
            vscode.Uri.parse(device.verification_uri_complete || device.verification_uri)
        )

        void vscode.window
            .showInformationMessage(
                `TestGenAI sign-in code: ${device.user_code}. Approve sign-in in your browser.`,
                'Copy Code'
            )
            .then((action) => {
                if (action === 'Copy Code') {
                    void vscode.env.clipboard.writeText(device.user_code)
                }
            })

        const tokenData = await vscode.window.withProgress(
            {
                location: vscode.ProgressLocation.Notification,
                title: `Waiting for TestGenAI browser sign-in (${device.user_code})...`,
                cancellable: true,
            },
            async (_progress, cancellationToken) => {
                const deadline = Date.now() + device.expires_in * 1000
                let intervalSec = device.interval || 5

                while (Date.now() < deadline) {
                    if (cancellationToken.isCancellationRequested) {
                        throw new Error('Sign-in cancelled.')
                    }
                    await sleep(intervalSec * 1000)

                    const poll = await postJson<
                        TokenApiResponse & { error?: string; interval?: number }
                    >(`${backendUrl}/auth/device/token`, {
                        device_code: device.device_code,
                    })

                    if (poll.status >= 200 && poll.status < 300) {
                        return poll.data
                    }
                    const errCode = poll.data.error
                    if (errCode === 'authorization_pending') {
                        continue
                    }
                    if (errCode === 'slow_down') {
                        intervalSec = poll.data.interval || intervalSec + 5
                        continue
                    }
                    if (errCode === 'access_denied') {
                        throw new Error('Sign-in denied in browser.')
                    }
                    if (errCode === 'expired_token') {
                        throw new Error('Device sign-in code expired.')
                    }
                    throw new Error(`Unexpected auth status (${poll.status}).`)
                }

                throw new Error('Device sign-in timed out.')
            }
        )

        const stored: StoredVsCodeSession = {
            id: tokenData.session.id,
            backendUrl,
            accessToken: tokenData.access_token,
            refreshToken: tokenData.refresh_token,
            account: {
                id: tokenData.user.id,
                label: `${tokenData.user.login} (${tokenData.user.provider})`,
            },
            scopes: [...scopes],
        }

        await this.secrets.store(secretKey(backendUrl), JSON.stringify(stored))
        const session = this.toVsCodeSession(stored, scopes)
        this._onDidChangeSessions.fire({
            added: [session],
            removed: [],
            changed: [],
        })
        return session
    }

    async removeSession(sessionId: string): Promise<void> {
        const backendUrl = normalizeUrl(ConfigService.getConfig().backendUrl)
        const stored = await this.readSession(backendUrl)
        if (!stored || stored.id !== sessionId) {
            return
        }

        try {
            await postJson(
                `${backendUrl}/auth/logout`,
                {},
                stored.accessToken,
                10000
            )
        } catch {
            // Clear local secret even if backend unreachable
        }

        await this.secrets.delete(secretKey(backendUrl))
        const removed = this.toVsCodeSession(stored, stored.scopes)
        this._onDidChangeSessions.fire({
            added: [],
            removed: [removed],
            changed: [],
        })
    }

    private async readSession(
        backendUrl: string
    ): Promise<StoredVsCodeSession | null> {
        const raw = await this.secrets.get(secretKey(backendUrl))
        if (!raw) return null
        try {
            return JSON.parse(raw) as StoredVsCodeSession
        } catch {
            return null
        }
    }

    private async refreshStoredSession(
        current: StoredVsCodeSession
    ): Promise<StoredVsCodeSession> {
        const res = await postJson<TokenApiResponse>(
            `${current.backendUrl}/auth/refresh`,
            { refresh_token: current.refreshToken }
        )
        if (res.status < 200 || res.status >= 300) {
            throw new Error('Refresh failed')
        }
        const updated: StoredVsCodeSession = {
            ...current,
            id: res.data.session?.id || current.id,
            accessToken: res.data.access_token,
            refreshToken: res.data.refresh_token,
        }
        await this.secrets.store(
            secretKey(current.backendUrl),
            JSON.stringify(updated)
        )
        return updated
    }

    private toVsCodeSession(
        stored: StoredVsCodeSession,
        scopes: readonly string[]
    ): vscode.AuthenticationSession {
        return {
            id: stored.id,
            accessToken: stored.accessToken,
            account: stored.account,
            scopes: [...scopes],
        }
    }
}
