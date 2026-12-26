import * as vscode from 'vscode'
import { handleGenerateCommand } from './commands/generate.command'
import { handleExpandCommand } from './commands/expand.command'
import { handleInspectCommand } from './commands/inspect.command'
import {
    TESTGENAI_AUTH_PROVIDER_ID,
    TestGenAIAuthProvider,
} from './auth/testgenai.auth-provider'
import { StatusBarManager } from './utils/status-bar'
import { log } from './utils/logger'

let statusBar: StatusBarManager | undefined

export function activate(context: vscode.ExtensionContext): void {
    log('TestGenAI Extension is active and ready!')
    statusBar = new StatusBarManager()
    context.subscriptions.push(statusBar)

    const authProvider = new TestGenAIAuthProvider(context.secrets)
    const authReg = vscode.authentication.registerAuthenticationProvider(
        TESTGENAI_AUTH_PROVIDER_ID,
        'TestGenAI',
        authProvider,
        { supportsMultipleAccounts: false }
    )

    const signInCmd = vscode.commands.registerCommand(
        'testgenai.signIn',
        async () => {
            const session = await vscode.authentication.getSession(
                TESTGENAI_AUTH_PROVIDER_ID,
                [],
                { createIfNone: true }
            )
            if (session) {
                vscode.window.showInformationMessage(
                    `Signed in to TestGenAI as ${session.account.label}`
                )
            }
        }
    )

    const signOutCmd = vscode.commands.registerCommand(
        'testgenai.signOut',
        async () => {
            const sessions = await authProvider.getSessions([])
            for (const s of sessions) {
                await authProvider.removeSession(s.id)
            }
            vscode.window.showInformationMessage('Signed out of TestGenAI.')
        }
    )

    const generateCmd = vscode.commands.registerCommand(
        'testgenai.generateCurrentFile',
        (uri?: vscode.Uri) => handleGenerateCommand(uri, statusBar!)
    )

    const expandCmd = vscode.commands.registerCommand(
        'testgenai.expandCoverage',
        (uri?: vscode.Uri) => handleExpandCommand(uri, statusBar!)
    )

    const inspectCmd = vscode.commands.registerCommand(
        'testgenai.inspectGaps',
        (uri?: vscode.Uri) => handleInspectCommand(uri)
    )

    context.subscriptions.push(
        authProvider,
        authReg,
        signInCmd,
        signOutCmd,
        generateCmd,
        expandCmd,
        inspectCmd
    )
}

export function deactivate(): void {
    if (statusBar) {
        statusBar.dispose()
    }
}
