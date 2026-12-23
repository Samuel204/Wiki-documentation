import type { CompletionSource } from '@codemirror/autocomplete'
import ts from 'typescript'
import es5Lib from 'typescript/lib/lib.es5.d.ts?raw'

export function createMemberCompletion(): CompletionSource {
    const fileName = '/playground.jsx'
    const libName = '/lib.es5.d.ts'
    const libSnapshot = ts.ScriptSnapshot.fromString(es5Lib)
    let code = ''
    let version = 0

    const service = ts.createLanguageService({
        getCompilationSettings: () => ({
            allowJs: true,
            jsx: ts.JsxEmit.Preserve,
        }),
        getScriptFileNames: () => [fileName],
        getScriptVersion: (name) => name === fileName ? String(version) : '0',
        getScriptSnapshot: (name) => {
            if (name === fileName) return ts.ScriptSnapshot.fromString(code)
            if (name === libName) return libSnapshot
            return undefined
        },
        getCurrentDirectory: () => '/',
        getDefaultLibFileName: () => libName,
        fileExists: (name) => name === fileName || name === libName,
        readFile: (name) => {
            if (name === fileName) return code
            if (name === libName) return es5Lib
            return undefined
        },
    })

    return (context) => {
        const member = context.matchBefore(/\.[\w$]*$/)
        if (!member) return null

        const nextCode = context.state.doc.toString()
        if (nextCode !== code) {
            code = nextCode
            version++
        }

        const result = service.getCompletionsAtPosition(fileName, context.pos, {})
        if (!result?.isMemberCompletion || !result.entries.length) return null

        return {
            from: member.from + 1,
            options: result.entries.map(({ name, kind }) => ({
                label: name,
                type: kind === 'method' ? 'method' : 'property',
            })),
        }
    }
}