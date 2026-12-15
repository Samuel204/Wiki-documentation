import {
    snippetCompletion,
    type Completion,
    type CompletionContext,
    type CompletionResult,
} from '@codemirror/autocomplete'

const HTML_TAGS = [
    'div', 'span', 'p', 'a', 'button', 'input', 'textarea', 'select', 'option', 'label', 'form',
    'ul', 'ol', 'li', 'img', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'section', 'header', 'footer',
    'main', 'nav', 'article', 'aside', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'pre', 'code',
    'strong', 'em', 'small', 'br', 'hr', 'canvas', 'svg', 'video', 'audio', 'details', 'summary',
]

const EVENTS = [
    'onClick', 'onChange', 'onInput', 'onSubmit', 'onKeyDown', 'onKeyUp', 'onFocus', 'onBlur',
    'onMouseEnter', 'onMouseLeave', 'onMouseDown', 'onMouseUp', 'onMouseMove', 'onDoubleClick',
    'onContextMenu', 'onScroll', 'onWheel', 'onPointerDown', 'onPointerUp', 'onPointerMove',
    'onTouchStart', 'onTouchEnd', 'onDragStart', 'onDragOver', 'onDrop', 'onLoad', 'onError',
]

const EXPRESSION_ATTRS = ['style', 'key', 'ref', 'value', 'checked', 'defaultValue', 'children', 'dangerouslySetInnerHTML']
const STRING_ATTRS = ['className', 'id', 'type', 'name', 'placeholder', 'href', 'src', 'alt', 'title', 'htmlFor', 'role', 'target', 'rel']
const BOOLEAN_ATTRS = ['disabled', 'readOnly', 'required', 'autoFocus', 'multiple', 'hidden']

const ATTRIBUTE_OPTIONS: readonly Completion[] = [
    ...EVENTS.map((name, i) => snippetCompletion(`${name}={\${}}`, {
        label: name, type: 'function', detail: 'evento React', boost: name === 'onClick' ? 20 : 10 - i / 10,
    })),
    ...EXPRESSION_ATTRS.map((name) => snippetCompletion(`${name}={\${}}`, {
        label: name, type: 'property', detail: 'prop React',
    })),
    ...STRING_ATTRS.map((name) => snippetCompletion(`${name}="\${}"`, {
        label: name, type: 'property', detail: 'attributo', boost: name === 'className' ? 15 : 0,
    })),
    ...BOOLEAN_ATTRS.map((name): Completion => ({ label: name, type: 'property', detail: 'booleano' })),
]

const TAG_OPTIONS: readonly Completion[] = HTML_TAGS.map((label) => ({ label, type: 'type', detail: 'HTML' }))

const COMPONENT_NAME = /(?:function\s+|(?:const|let|var|class)\s+)([A-Z][\w$]*)/g

function componentNames(sources: readonly string[]): Completion[] {
    const names = new Set<string>()
    for (const source of sources) {
        for (const match of source.matchAll(COMPONENT_NAME)) names.add(match[1])
    }
    return Array.from(names, (label) => ({ label, type: 'class', detail: 'componente', boost: 5 }))
}

/** `<` di apertura JSX? Esclude confronti (`a < b`) e generics (`useState<T>`). */
function looksLikeJsxStart(doc: string, start: number): boolean {
    const before = doc.slice(Math.max(0, start - 50), start).trimEnd()
    if (!before) return true
    if (/(?:^|[^\w$])(?:return|yield|await|default)$/.test(before)) return true
    return !/[\w$)\]]$/.test(before)
}

/** Testo dal `<` del tag aperto fino al cursore, oppure null se non siamo in un tag. */
function openTagText(doc: string, pos: number): string | null {
    const start = doc.lastIndexOf('<', pos - 1)
    if (start < 0 || !looksLikeJsxStart(doc, start)) return null

    const text = doc.slice(start, pos)
    if (text.startsWith('</')) return null

    let quote: string | null = null
    let depth = 0

    for (const char of text.slice(1)) {
        if (quote) {
            if (char === quote) quote = null
        } else if (char === '{') {
            depth++
        } else if (char === '}') {
            depth = Math.max(0, depth - 1)
        } else if (depth === 0 && (char === '"' || char === "'")) {
            quote = char
        } else if (depth === 0 && char === '>') {
            return null // tag già chiuso
        }
    }

    return text
}

/** true se il cursore è dentro "..." o {...} di un attributo */
function insideValue(text: string): boolean {
    let quote: string | null = null
    let depth = 0

    for (const char of text) {
        if (quote) {
            if (char === quote) quote = null
        } else if (depth === 0 && (char === '"' || char === "'")) {
            quote = char
        } else if (char === '{') {
            depth++
        } else if (char === '}') {
            depth = Math.max(0, depth - 1)
        }
    }

    return quote !== null || depth > 0
}

export function createJsxCompletion(getSources: () => readonly string[]) {
    return (context: CompletionContext): CompletionResult | null => {
        const doc = context.state.doc.toString()
        const text = openTagText(doc, context.pos)
        if (!text) return null

        // Nome del tag: "<", "<di", "<Tes"
        const tag = /^<([\w$.]*)$/.exec(text)
        if (tag) {
            return {
                from: context.pos - tag[1].length,
                options: [...componentNames([doc, ...getSources()]), ...TAG_OPTIONS],
                validFor: /^[\w$.]*$/,
            }
        }

        // Attributi: serve "<nomeTag " prima, e non essere dentro un valore
        if (!/^<[A-Za-z][\w$.:-]*\s/.test(text) || insideValue(text)) return null

        const attr = /\s([\w-]*)$/.exec(text)
        if (!attr || (!attr[1] && !context.explicit)) return null

        return {
            from: context.pos - attr[1].length,
            options: ATTRIBUTE_OPTIONS,
            validFor: /^[\w-]*$/,
        }
    }
}