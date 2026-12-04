
import * as React from 'react'
import { createPortal, flushSync } from 'react-dom'
import { createRoot, hydrateRoot } from 'react-dom/client'
import { scopeCompletionSource } from '@codemirror/lang-javascript'
import { ifNotIn } from '@codemirror/autocomplete'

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

export const pgScopeCompletion = ifNotIn(DONT_COMPLETE, scopeSource)