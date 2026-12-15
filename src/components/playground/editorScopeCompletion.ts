import * as React from 'react'
import { createPortal, flushSync } from 'react-dom'
import { createRoot, hydrateRoot } from 'react-dom/client'
import {
    completionPath,
    localCompletionSource,
    scopeCompletionSource,
    tsxLanguage,
} from '@codemirror/lang-javascript'
import {
    CompletionContext,
    ifNotIn,
    type Completion,
    type CompletionResult,
} from '@codemirror/autocomplete'
import { ensureSyntaxTree } from '@codemirror/language'
import { EditorState } from '@codemirror/state'

const reactApi = Object.fromEntries(
    Object.entries(React).filter(
        ([name]) => name !== 'default' && !name.startsWith('__'),
    ),
)

const DONT_COMPLETE = [
    'TemplateString', 'String', 'RegExp',
    'LineComment', 'BlockComment',
    'VariableDefinition', 'TypeDefinition', 'Label',
    'PropertyDefinition',
    'PrivatePropertyDefinition', 'PrivatePropertyName',
    'JSXText', 'JSXAttributeValue',
]

const PRIORITY: Readonly<Record<string, readonly string[]>> = {
    '': [
        'document', 'console', 'window', 'React', 'ReactDOM',
        'Math', 'JSON', 'Array', 'Object', 'Promise', 'fetch',
        'setTimeout', 'clearTimeout',
    ],
    document: [
        'getElementById', 'querySelector', 'querySelectorAll',
        'createElement', 'addEventListener', 'removeEventListener',
        'body', 'head', 'title', 'documentElement', 'activeElement',
        'getElementsByClassName', 'getElementsByTagName',
        'createTextNode', 'createDocumentFragment',
    ],
    window: [
        'document', 'localStorage', 'sessionStorage', 'location',
        'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval',
        'addEventListener', 'removeEventListener',
        'requestAnimationFrame', 'innerWidth', 'innerHeight',
        'alert', 'confirm', 'prompt',
    ],
    console: [
        'log', 'error', 'warn', 'info', 'table', 'clear',
        'group', 'groupEnd', 'time', 'timeEnd',
    ],
    React: [
        'useState', 'useEffect', 'useRef', 'useMemo', 'useCallback',
        'useContext', 'useReducer', 'useLayoutEffect',
        'createElement', 'Fragment', 'createContext', 'memo', 'forwardRef', 'lazy',
    ],
    ReactDOM: ['createRoot'],
    Math: ['round', 'floor', 'ceil', 'random', 'max', 'min', 'abs', 'pow', 'sqrt', 'PI'],
    JSON: ['stringify', 'parse'],
    Array: ['isArray', 'from', 'of'],
    Object: ['keys', 'values', 'entries', 'assign', 'fromEntries', 'freeze'],
    Promise: ['all', 'allSettled', 'race', 'any', 'resolve', 'reject'],
}

function refine(
    result: CompletionResult | null,
    objectName: string,
): CompletionResult | null {
    if (!result) return null

    const priority = Object.hasOwn(PRIORITY, objectName)
        ? PRIORITY[objectName] ?? []
        : []

    const options = result.options
        .filter(({ label }) => !label.startsWith('_') && label !== 'constructor')
        .map((option): Completion => {
            const index = priority.indexOf(option.label)
            if (index >= 0) return { ...option, boost: 90 - index }

            const noisy = /^on[a-z]/.test(option.label)
                || /^[A-Z][A-Z0-9_]+$/.test(option.label)
                || /^webkit/i.test(option.label)

            return { ...option, boost: noisy ? -90 : (option.boost ?? 0) }
        })

    return options.length ? { ...result, options } : null
}

const scopeSource = scopeCompletionSource({
    window,
    document,
    console,
    navigator,
    Math,
    JSON,
    Object,
    Array,
    String,
    Number,
    Date,
    Promise,
    Map,
    Set,
    URL,
    fetch,
    setTimeout,
    clearTimeout,
    React: reactApi,
    ReactDOM: { createRoot, hydrateRoot, createPortal, flushSync },
})

export const pgScopeCompletion = ifNotIn(DONT_COMPLETE, (context) => {
    const objectName = completionPath(context)?.path.join('.') ?? ''
    const result = scopeSource(context)

    return result instanceof Promise
        ? result.then((value) => refine(value, objectName))
        : refine(result, objectName)
})

export function createSharedCompletion(getSources: () => readonly string[]) {
    const cache = new Map<string, readonly Completion[]>()

    return ifNotIn(DONT_COMPLETE, (context) => {
        const target = completionPath(context)
        if (!target?.name || target.path.length > 0) return null

        const sources = new Set(getSources())
        for (const source of cache.keys()) {
            if (!sources.has(source)) cache.delete(source)
        }

        const seen = new Set(
            localCompletionSource(context)?.options.map(({ label }) => label),
        )
        const options: Completion[] = []

        for (const source of sources) {
            let names = cache.get(source)
            if (!names) {
                const state = EditorState.create({
                    doc: `${source}\n;\n__pg_probe__`,
                    extensions: [tsxLanguage],
                })
                if (!ensureSyntaxTree(state, state.doc.length, 30)) continue

                names = localCompletionSource(
                    new CompletionContext(state, state.doc.length, true),
                )?.options ?? []
                cache.set(source, names)
            }

            for (const option of names) {
                if (seen.has(option.label)) continue
                seen.add(option.label)
                options.push({ ...option, detail: 'altra scheda' })
            }
        }

        return options.length
            ? { from: context.pos - target.name.length, options }
            : null
    })
}