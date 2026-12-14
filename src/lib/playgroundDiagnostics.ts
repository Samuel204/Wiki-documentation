import { StateEffect, StateField, type Extension, type Text } from '@codemirror/state'
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language'
import { type EditorView } from '@codemirror/view'

import {
    linter,
    setDiagnostics,
    type Diagnostic,
} from '@codemirror/lint'

export interface PlaygroundEditorError {
    line: number
    col?: number | null
    message: string
}

const runtimeErrorsEffect = StateEffect.define<readonly PlaygroundEditorError[]>()

const runtimeErrorsField = StateField.define<readonly PlaygroundEditorError[]>({
    create: () => [],
    update(errors, transaction) {
        let next = transaction.docChanged ? [] : errors

        for (const effect of transaction.effects) {
            if (effect.is(runtimeErrorsEffect)) next = effect.value
        }

        return next
    },
})

function isJsxCommentOnly(doc: Text, from: number, to: number): boolean {
    const before = doc.sliceString(Math.max(0, from - 2000), from)
    const after = doc.sliceString(to, Math.min(doc.length, to + 200))

    // Prima: "{" + solo spazi/commenti a blocco. Dopo: spazi + "}".
    // Caso A: errore a larghezza zero prima di "}".
    const emptyBefore = /\{\s*(?:\/\*(?:(?!\*\/)[\s\S])*\*\/\s*)+$/
    if (emptyBefore.test(before) && /^\s*\}/.test(after)) return true

    // Caso B: il nodo di errore copre proprio la "}".
    if (doc.sliceString(from, to).trim() === '}' && emptyBefore.test(before)) return true

    return false
}

function syntaxDiagnostics(view: EditorView): Diagnostic[] {
    const diagnostics: Diagnostic[] = []
    const { doc } = view.state

    // Concede al parser un piccolo budget per completare anche i file lunghi.
    const tree = ensureSyntaxTree(view.state, doc.length, 30) ?? syntaxTree(view.state)

    tree.iterate({
        enter(node) {
            if (!node.type.isError) return

            // {/* commento */}: non è un errore di sintassi.
            if (isJsxCommentOnly(doc, node.from, node.to)) return

            const from = Math.min(node.from, doc.length)
            const to = Math.min(Math.max(node.to, from + 1), doc.length)

            diagnostics.push({
                from,
                to,
                severity: 'error',
                source: 'Sintassi',
                message: 'Sintassi non valida o incompleta in questo punto.',
            })
        },
    })

    return diagnostics
}

function runtimeDiagnostics(
    view: EditorView,
    errors: readonly PlaygroundEditorError[],
): Diagnostic[] {
    const { doc } = view.state

    return errors.flatMap((error): Diagnostic[] => {
        if (!Number.isInteger(error.line) || error.line < 1 || error.line > doc.lines) {
            return []
        }

        const line = doc.line(error.line)
        const offset = error.col == null ? 0 : Math.max(0, error.col - 1)
        const from = Math.min(line.from + offset, line.to)

        // Estende la sottolineatura all'intero identificatore/parola.
        const word = /^[\p{L}\p{N}_$]+/u.exec(doc.sliceString(from, line.to))
        const to = word
            ? from + word[0].length
            : Math.min(from + 1, line.to)

        return [{
            from,
            to,
            severity: 'error',
            source: 'Esecuzione',
            message: error.message,
        }]
    })
}

export function playgroundDiagnostics(): Extension {
    return [
        runtimeErrorsField,
        linter(
            (view) => [
                ...syntaxDiagnostics(view),
                ...runtimeDiagnostics(view, view.state.field(runtimeErrorsField)),
            ],
            {
                delay: 350,
                needsRefresh: (update) => update.transactions.some(
                    (transaction) => transaction.effects.some(
                        (effect) => effect.is(runtimeErrorsEffect),
                    ),
                ),
            },
        ),
    ]
}

export function setPlaygroundRuntimeErrors(
    view: EditorView,
    errors: readonly PlaygroundEditorError[],
): void {
    const diagnostics: Diagnostic[] = [
        ...syntaxDiagnostics(view),
        ...runtimeDiagnostics(view, errors),
    ]

    view.dispatch(
        {
            effects: runtimeErrorsEffect.of(errors),
        },
        setDiagnostics(view.state, diagnostics),
    )
}