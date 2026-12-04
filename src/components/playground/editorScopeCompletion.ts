import * as React from 'react'
import { createPortal, flushSync } from 'react-dom'
import { createRoot, hydrateRoot } from 'react-dom/client'
import {
    completionPath,
    scopeCompletionSource,
} from '@codemirror/lang-javascript'
import {
    ifNotIn,
    type Completion,
    type CompletionContext,
    type CompletionResult,
} from '@codemirror/autocomplete'

const reactApi = Object.fromEntries(
    Object.entries(React).filter(
        ([name]) => name !== 'default' && !name.startsWith('__'),
    ),
)

// Stessi nodi usati internamente da @codemirror/lang-javascript per
// sopprimere i propri suggerimenti (stringhe, commenti, testo JSX, ecc.).
const DONT_COMPLETE = [
    'TemplateString', 'String', 'RegExp',
    'LineComment', 'BlockComment',
    'VariableDefinition', 'TypeDefinition', 'Label',
    'PropertyDefinition', 'PropertyName',
    'PrivatePropertyDefinition', 'PrivatePropertyName',
    'JSXText', 'JSXAttributeValue',
]

/** Membri più usati, mostrati per primi dopo `oggetto.` */
const PRIORITY: Record<string, readonly string[]> = {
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
    console: ['log', 'error', 'warn', 'info', 'table', 'clear', 'group', 'groupEnd', 'time', 'timeEnd'],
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

/** Proprietà interne o rumorose da non mostrare mai. */
function isHidden(label: string): boolean {
    return label.startsWith('_') || label === 'constructor'
}

/** Proprietà poco utili: restano disponibili ma in fondo alla lista. */
function isNoisy(label: string): boolean {
    return /^on[a-z]/.test(label)          // onclick, onabort, ...
        || /^[A-Z][A-Z0-9_]+$/.test(label) // ELEMENT_NODE, ...
        || /^webkit/i.test(label)
}

function refine(
    result: CompletionResult | null,
    objectName: string,
): CompletionResult | null {
    if (!result) return null

    const priority = PRIORITY[objectName] ?? []

    const options = result.options
        .filter((option) => !isHidden(option.label))
        .map((option): Completion => {
            const index = priority.indexOf(option.label)

            if (index >= 0) {
                return { ...option, boost: 90 - index }
            }

            return { ...option, boost: isNoisy(option.label) ? -90 : (option.boost ?? 0) }
        })

    return options.length > 0 ? { ...result, options } : null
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

function smartScopeSource(context: CompletionContext) {
    const path = completionPath(context)
    const objectName = path?.path.join('.') ?? ''
    const result = scopeSource(context)

    return result instanceof Promise
        ? result.then((value) => refine(value, objectName))
        : refine(result, objectName)
}

export const pgScopeCompletion = ifNotIn(DONT_COMPLETE, smartScopeSource)