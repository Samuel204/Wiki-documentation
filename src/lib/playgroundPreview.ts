import previewHtml from './playgroundMarkup/playground.html?raw'
import playgroundRuntime from './playgroundMarkup/playground.js?raw'

interface PlaygroundSourcePosition {
    fileId: string | null
    fileName: string
    line: number
    col: number
}

export interface PlaygroundMessage {
    __pg: true
    runToken: string
    type: 'log' | 'error'
    message: string
    phase?: 'console' | 'syntax' | 'runtime'
    /** null identifica App.tsx; undefined significa posizione sconosciuta. */
    fileId?: string | null
    fileName?: string
    line?: number | null
    col?: number | null
    related?: PlaygroundSourcePosition
}

export interface ExtraFile {
    id: string
    name: string
    code: string
}

function isPositiveInteger(value: unknown): value is number {
    return typeof value === 'number' && Number.isInteger(value) && value >= 1
}

function isSourcePosition(data: unknown): data is PlaygroundSourcePosition {
    if (typeof data !== 'object' || data === null) return false

    const position = data as Record<string, unknown>

    return (position.fileId === null || typeof position.fileId === 'string')
        && typeof position.fileName === 'string'
        && isPositiveInteger(position.line)
        && isPositiveInteger(position.col)
}

export function isPlaygroundMessage(data: unknown): data is PlaygroundMessage {
    if (typeof data !== 'object' || data === null) return false

    const value = data as Record<string, unknown>

    return value.__pg === true
        && typeof value.runToken === 'string'
        && (value.type === 'log' || value.type === 'error')
        && typeof value.message === 'string'
        && (
            value.phase === undefined
            || value.phase === 'console'
            || value.phase === 'syntax'
            || value.phase === 'runtime'
        )
        && (value.fileId == null || typeof value.fileId === 'string')
        && (value.fileName === undefined || typeof value.fileName === 'string')
        && (value.line == null || isPositiveInteger(value.line))
        && (value.col == null || isPositiveInteger(value.col))
        && (value.related === undefined || isSourcePosition(value.related))
}

/** Serializza i dati per il tag script JSON senza permetterne la chiusura anticipata. */
function toScriptString(value: unknown): string {
    const json = JSON.stringify(value)
    if (json === undefined) throw new TypeError('Valore non serializzabile')

    return json
        .replace(/</g, '\\u003c')
        .replace(/\u2028/g, '\\u2028')
        .replace(/\u2029/g, '\\u2029')
}

export function buildPreviewDocument(
    userCode: string,
    extraFiles: ExtraFile[] = [],
    runToken = '',
): string {
    const files = [
        ...extraFiles,
        { id: null, name: 'App.tsx', code: userCode },
    ]

    let fullCode = ''
    const ranges: {
        id: string | null
        name: string
        startLine: number
        endLine: number
    }[] = []

    for (const file of files) {
        // Separa le istruzioni e mantiene distinti gli intervalli,
        // anche quando uno dei file è vuoto.
        if (ranges.length > 0) fullCode += '\n;\n'

        const code = file.code.replace(/\r\n?/g, '\n')
        const startLine = fullCode.split('\n').length

        ranges.push({
            id: file.id,
            name: file.name,
            startLine,
            endLine: startLine + code.split('\n').length - 1,
        })

        fullCode += code
    }

    const input = toScriptString({ runToken, files: ranges, code: fullCode })

    return previewHtml.replace(
        /__PLAYGROUND_INPUT__|__PLAYGROUND_RUNTIME__/g,
        (marker) => marker === '__PLAYGROUND_INPUT__' ? input : playgroundRuntime,
    )
}