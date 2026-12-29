import * as http from 'http'
import * as https from 'https'
import { spawn, spawnSync } from 'child_process'
import * as path from 'path'
import * as fs from 'fs'
import * as os from 'os'
import { log } from '../utils/logger'

export interface GenerationOutput {
    success: boolean
    output: string
    specPath?: string
    score?: number
    coverage?: number
    error?: string
}

const CLI_NPM_PACKAGE = '@akshay_sangani/testgenai'

function buildExtendedPath(): string {
    const existing = process.env.PATH || ''
    if (process.platform === 'win32') {
        return existing
    }

    const extraDirs: string[] = []
    const nvmVersionsDir = path.join(os.homedir(), '.nvm', 'versions', 'node')
    try {
        if (fs.existsSync(nvmVersionsDir)) {
            const versions = fs.readdirSync(nvmVersionsDir).sort().reverse()
            for (const ver of versions) {
                const binDir = path.join(nvmVersionsDir, ver, 'bin')
                if (fs.existsSync(binDir)) {
                    extraDirs.push(binDir)
                    break
                }
            }
        }
    } catch {
        // Non-fatal if home nvm directory cannot be scanned
    }

    const candidates = [
        ...extraDirs,
        path.join(os.homedir(), '.npm-global', 'bin'),
        path.join(os.homedir(), '.volta', 'bin'),
        '/opt/homebrew/bin',
        '/usr/local/bin',
        '/usr/bin',
        '/bin',
    ]

    const currentParts = existing.split(path.delimiter).filter(Boolean)
    return Array.from(new Set([...candidates, ...currentParts])).join(path.delimiter)
}

function commandExists(cmd: string, envPath: string): boolean {
    const probe = process.platform === 'win32' ? 'where' : 'which'
    const res = spawnSync(probe, [cmd], {
        env: { ...process.env, PATH: envPath },
        stdio: 'ignore',
    })
    return res.status === 0
}

function resolveCliCommand(
    cliArgs: string[],
    envPath: string
): { bin: string; args: string[] } {
    const siblingCliJs = path.resolve(
        __dirname,
        '../../../testgenai-cli/dist/index.js'
    )
    if (fs.existsSync(siblingCliJs) && commandExists('node', envPath)) {
        return { bin: 'node', args: [siblingCliJs, ...cliArgs] }
    }

    if (commandExists('testgenai', envPath)) {
        const bin = process.platform === 'win32' ? 'testgenai.cmd' : 'testgenai'
        return { bin, args: cliArgs }
    }

    const npxBin = process.platform === 'win32' ? 'npx.cmd' : 'npx'
    return { bin: npxBin, args: ['-y', CLI_NPM_PACKAGE, ...cliArgs] }
}

export class BackendClient {
    public static async checkHealth(apiUrl: string): Promise<boolean> {
        return new Promise((resolve) => {
            try {
                const url = new URL(`${apiUrl}/health`)
                const client = url.protocol === 'https:' ? https : http
                const req = client.get(url, { timeout: 45000 }, (res) => {
                    resolve(res.statusCode === 200)
                })
                req.on('error', () => resolve(false))
                req.on('timeout', () => {
                    req.destroy()
                    resolve(false)
                })
            } catch {
                resolve(false)
            }
        })
    }

    public static runCli(
        sourceFilePath: string,
        apiUrl: string,
        minCoverage: number,
        expand = false,
        onProgress?: (data: string) => void,
        authToken?: string
    ): Promise<GenerationOutput> {
        return new Promise((resolve) => {
            const cliArgs = [
                sourceFilePath,
                '-C',
                String(minCoverage),
                ...(expand ? ['-e'] : []),
                '-y',
                '-u',
                apiUrl,
            ]

            const extendedPath = buildExtendedPath()
            const { bin, args } = resolveCliCommand(cliArgs, extendedPath)
            log(`Executing: ${bin} ${args.join(' ')}`)

            let settled = false
            const finish = (result: GenerationOutput): void => {
                if (settled) return
                settled = true
                resolve(result)
            }

            const child = spawn(bin, args, {
                cwd: path.dirname(sourceFilePath),
                shell: process.platform === 'win32',
                env: {
                    ...process.env,
                    PATH: extendedPath,
                    ...(authToken ? { TESTGENAI_AUTH_TOKEN: authToken } : {}),
                },
            })

            let fullOutput = ''
            let errOutput = ''

            child.stdout?.on('data', (chunk: Buffer | string) => {
                const str = chunk.toString()
                fullOutput += str
                log(str.trimEnd())
                onProgress?.(str)
            })

            child.stderr?.on('data', (chunk: Buffer | string) => {
                const str = chunk.toString()
                errOutput += str
                log(`[stderr] ${str.trimEnd()}`)
                onProgress?.(str)
            })

            child.on('error', (err) => {
                log(`Failed to launch CLI: ${err.message}`)
                finish({
                    success: false,
                    output: fullOutput,
                    error: `Could not launch TestGenAI CLI (${err.message}). Ensure Node.js 18+ and npm are installed, or run "npm install -g ${CLI_NPM_PACKAGE}".`,
                })
            })

            child.on('close', (code) => {
                log(`Process exited with code ${code}`)

                const scoreMatch = fullOutput.match(/Score:\s*(\d+)\/(\d+)/)
                const score = scoreMatch ? parseInt(scoreMatch[1], 10) : undefined

                const covMatch = fullOutput.match(/Coverage:\s*(\d+)%/)
                const coverage = covMatch ? parseInt(covMatch[1], 10) : undefined

                const parsed = path.parse(sourceFilePath)
                const specPath = path.join(parsed.dir, `${parsed.name}.spec${parsed.ext}`)

                if (code === 0) {
                    finish({
                        success: true,
                        output: fullOutput,
                        specPath,
                        score,
                        coverage,
                    })
                } else {
                    finish({
                        success: false,
                        output: fullOutput,
                        error: errOutput || 'TestGenAI CLI execution exited with non-zero status',
                        specPath,
                        score,
                        coverage,
                    })
                }
            })
        })
    }
}
