import { completionPath, tsxLanguage } from '@codemirror/lang-javascript'
import {
    ifNotIn,
    type Completion,
    type CompletionResult,
} from '@codemirror/autocomplete'
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language'

type SyntaxNode = ReturnType<typeof syntaxTree>['topNode']
type ReadText = (from: number, to: number) => string

const IDENTIFIER = /^[$_\p{ID_Start}][$\u200C\u200D\p{ID_Continue}]*$/u

const SKIP_CONTEXTS = [
    'LineComment', 'BlockComment', 'String', 'TemplateString', 'RegExp',
    'JSXText', 'JSXAttributeValue',
    'VariableDefinition', 'PropertyDefinition', 'PrivatePropertyName',
]

function isComment(node: SyntaxNode): boolean {
    return node.name === 'LineComment' || node.name === 'BlockComment'
}

function objectDeclarations(root: SyntaxNode, read: ReadText) {
    const declarations = new Map<string, SyntaxNode | null>()

    for (const statement of root.getChildren('VariableDeclaration')) {
        for (const binding of statement.getChildren('VariableDefinition')) {
            const name = read(binding.from, binding.to)
            let value = binding.nextSibling

            while (value) {
                const token = read(value.from, value.to)
                if (!isComment(value) && value.name !== 'TypeAnnotation' && token !== '=') {
                    break
                }
                value = value.nextSibling
            }

            declarations.set(name, value?.name === 'ObjectExpression' ? value : null)
        }
    }

    return declarations
}

function objectProperties(object: SyntaxNode, read: ReadText) {
    const properties = new Map<string, {
        option: Completion
        nested: SyntaxNode | null
    }>()

    for (const property of object.getChildren('Property')) {
        let first = property.firstChild
        while (first && isComment(first)) first = first.nextSibling
        if (!first || read(first.from, first.to) === '[') continue

        const key = property.getChild('PropertyDefinition')
            ?? (first.name === 'VariableName' || first.name === 'String' ? first : null)
        if (!key) continue

        const raw = read(key.from, key.to)
        const label = /^(['"]).*\1$/u.test(raw) ? raw.slice(1, -1) : raw
        if (!IDENTIFIER.test(label)) continue

        let value = property.lastChild
        while (value && isComment(value)) value = value.prevSibling

        const isFunction = value?.name === 'ArrowFunction'
            || value?.name === 'FunctionExpression'
            || property.getChild('ParamList') !== null

        properties.set(label, {
            option: {
                label,
                type: isFunction ? 'function' : 'property',
                detail: 'oggetto utente',
            },
            nested: value?.name === 'ObjectExpression' ? value : null,
        })
    }

    return properties
}

export function createObjectKeyCompletion(getSources: () => readonly string[]) {
    const sharedCache = new Map<string, ReturnType<typeof objectDeclarations>>()

    return ifNotIn(SKIP_CONTEXTS, (context): CompletionResult | null => {
        const target = completionPath(context)
        const rootName = target?.path[0]
        if (!target || !rootName) return null

        const { state } = context
        const readCurrent: ReadText = (from, to) => state.doc.sliceString(from, to)
        const tree = ensureSyntaxTree(state, state.doc.length, 30) ?? syntaxTree(state)
        const current = objectDeclarations(tree.topNode, readCurrent)

        let object = current.get(rootName)
        let read = readCurrent

        if (!current.has(rootName)) {
            const sources = new Set(getSources())
            for (const source of sharedCache.keys()) {
                if (!sources.has(source)) sharedCache.delete(source)
            }

            for (const source of sources) {
                const readShared: ReadText = (from, to) => source.slice(from, to)
                let declarations = sharedCache.get(source)

                if (!declarations) {
                    declarations = objectDeclarations(
                        tsxLanguage.parser.parse(source).topNode,
                        readShared,
                    )
                    sharedCache.set(source, declarations)
                }

                if (declarations.has(rootName)) {
                    object = declarations.get(rootName)
                    read = readShared
                    break
                }
            }
        }

        for (const key of target.path.slice(1)) {
            if (!object) return null
            object = objectProperties(object, read).get(key)?.nested
        }

        if (!object) return null

        const options = Array.from(objectProperties(object, read).values(), ({ option }) => option)

        return options.length
            ? { from: context.pos - target.name.length, options }
            : null
    })
}