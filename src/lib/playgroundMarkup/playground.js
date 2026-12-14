(function () {
    const input = document.getElementById('playground-input')
    const overlay = document.getElementById('err-overlay')

    if (!input || !overlay) return

    const { runToken, files, code } = JSON.parse(input.textContent)
    let generatedMap = null
    let lastLoggedError = null

    function send(payload) {
        window.parent.postMessage({ __pg: true, runToken, ...payload }, '*')
    }

    function describeError(error) {
        if (!(error instanceof Error)) return String(error)

        const head = `${error.name || 'Error'}: ${error.message}`
        const stack = typeof error.stack === 'string' ? error.stack : ''

        if (!stack) return head
        return stack.includes(error.message) ? stack : `${head}\n${stack}`
    }

    function serialize(args) {
        return args.map((value) => {
            if (typeof value === 'string') return value
            if (value instanceof Error) return describeError(value)

            try {
                return JSON.stringify(value) ?? String(value)
            } catch {
                return String(value)
            }
        }).join(' ')
    }

    for (const level of ['log', 'info', 'warn', 'error']) {
        const original = console[level]

        console[level] = function (...args) {
            if (level === 'error') {
                // React può loggare l'errore originale prima di rilanciarlo dal CDN.
                for (const value of args) {
                    if (value instanceof Error) lastLoggedError = value
                }
            }

            send({
                type: level === 'error' || level === 'warn' ? 'error' : 'log',
                phase: 'console',
                message: serialize(args),
            })

            if (original) original.apply(console, args)
        }
    }

    function originalFilePosition(line, col) {
        for (const file of files) {
            if (line >= file.startLine && line <= file.endLine) {
                return {
                    fileId: file.id,
                    fileName: file.name,
                    line: line - file.startLine + 1,
                    col,
                }
            }
        }

        return null
    }

    // Decodifica un segmento Base64 VLQ della source map.
    function decodeSegment(segment) {
        const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
        const values = []
        let value = 0
        let shift = 0

        for (const char of segment) {
            const digit = alphabet.indexOf(char)
            if (digit < 0) return null

            value += (digit & 31) * 2 ** shift

            if (digit & 32) {
                shift += 5
            } else {
                const magnitude = Math.floor(value / 2)
                values.push(value % 2 === 1 ? -magnitude : magnitude)
                value = 0
                shift = 0
            }
        }

        return shift === 0 ? values : null
    }

    function mappedPosition(generatedLine, generatedCol) {
        if (!generatedMap || generatedLine < 1 || generatedCol < 1) return null

        const lines = generatedMap.mappings.split(';')
        if (generatedLine > lines.length) return null

        let source = 0
        let originalLine = 0
        let originalCol = 0
        let candidate = null

        for (let lineIndex = 0; lineIndex < generatedLine; lineIndex++) {
            let generatedColumn = 0

            for (const segment of lines[lineIndex].split(',')) {
                if (!segment) continue

                const fields = decodeSegment(segment)
                if (!fields?.length) return null

                generatedColumn += fields[0]

                if (fields.length >= 4) {
                    source += fields[1]
                    originalLine += fields[2]
                    originalCol += fields[3]
                }

                if (lineIndex === generatedLine - 1) {
                    if (generatedColumn > generatedCol - 1) break

                    candidate = fields.length >= 4 && source === 0
                        ? { line: originalLine + 1, col: originalCol + 1 }
                        : null
                }
            }
        }

        return candidate
            ? originalFilePosition(candidate.line, candidate.col)
            : null
    }

    function runtimePosition(error, source, line, col) {
        const stack = typeof error?.stack === 'string' ? error.stack : ''
        const match = stack.match(/playground-user\.js:(\d+):(\d+)/)

        if (match) {
            // La prima riga appartiene al wrapper, non al codice compilato.
            const fromStack = mappedPosition(Number(match[1]) - 1, Number(match[2]))
            if (fromStack) return fromStack
        }

        if (
            typeof source === 'string'
            && /playground-user\.js$/.test(source)
            && Number.isInteger(line)
            && Number.isInteger(col)
        ) {
            const fromEvent = mappedPosition(line - 1, col)
            if (fromEvent) return fromEvent
        }

        return undeclaredIdentifierPosition(error)
    }

    function undeclaredIdentifierPosition(error) {
        if (error?.name !== 'ReferenceError') return null

        const found = /Can't find variable: ([\w$]+)/.exec(error.message)
            || /^([\w$]+) is not defined/.exec(error.message)

        if (!found) return null
        const name = found[1]

        try {
            const ast = Babel.packages.parser.parse(code, {
                sourceType: 'module',
                plugins: ['jsx'],
                errorRecovery: true,
            })
            const traverse = Babel.packages.traverse.default || Babel.packages.traverse
            let loc = null

            traverse(ast, {
                Identifier(path) {
                    if (
                        !loc
                        && path.node.name === name
                        && path.isReferencedIdentifier()
                        && !path.scope.hasBinding(name)
                    ) {
                        loc = path.node.loc.start
                        path.stop()
                    }
                },
            })

            if (loc) return originalFilePosition(loc.line, loc.column + 1)
        } catch {
            // Se il parser non recupera l'AST, ripiega sulla ricerca testuale.
        }

        const lines = code.split('\n')
        const escapedName = name.replace(/\$/g, '\\$')
        const pattern = new RegExp(`(^|[^\\w$.])${escapedName}(?![\\w$])`)

        for (let i = 0; i < lines.length; i++) {
            const hit = pattern.exec(lines[i])
            if (hit) return originalFilePosition(i + 1, hit.index + hit[1].length + 1)
        }

        return null
    }

    function findPreviousDeclaration(error, name) {
        if (!error.loc || !Babel.packages) return null

        try {
            const ast = Babel.packages.parser.parse(code, {
                sourceType: 'module',
                plugins: ['jsx'],
                errorRecovery: true,
            })
            const types = Babel.packages.types
            let first = null
            let duplicateFound = false

            for (const statement of ast.program.body) {
                if (
                    statement.type !== 'VariableDeclaration'
                    || (statement.kind !== 'const' && statement.kind !== 'let')
                ) continue

                for (const declaration of statement.declarations) {
                    const bindings = types.getBindingIdentifiers(declaration.id, true)
                    if (!Object.hasOwn(bindings, name)) continue

                    for (const binding of bindings[name]) {
                        if (!binding.loc) continue

                        const start = binding.loc.start

                        if (start.line === error.loc.line && start.column === error.loc.column) {
                            duplicateFound = true
                        } else if (!first && (
                            start.line < error.loc.line
                            || (start.line === error.loc.line && start.column < error.loc.column)
                        )) {
                            first = start
                        }
                    }
                }
            }

            return duplicateFound && first
                ? originalFilePosition(first.line, first.column + 1)
                : null
        } catch {
            return null
        }
    }

    function showError(message, phase, position, related) {
        const where = position
            ? ` (${position.fileName}:${position.line}:${position.col})`
            : ''
        const origin = related
            ? `\nPrima dichiarazione: ${related.fileName}:${related.line}:${related.col}`
            : ''

        const visible = String(message)
            .split('\n')
            .filter((line) => !line.includes('cdnjs.cloudflare.com'))
            .join('\n')

        overlay.style.display = 'block'
        overlay.textContent = `Errore${where}:\n${visible}${origin}`

        send({
            type: 'error',
            phase,
            message: String(message),
            ...position,
            ...(related ? { related } : {}),
        })
    }

    window.addEventListener('error', (event) => {
        const error = event.error || lastLoggedError
        lastLoggedError = null

        showError(
            error
                ? describeError(error)
                : event.message || 'Errore di esecuzione',
            'runtime',
            runtimePosition(error, event.filename, event.lineno, event.colno),
        )
        event.preventDefault()
    })

    window.addEventListener('unhandledrejection', (event) => {
        showError(
            `Promise non gestita: ${describeError(event.reason)}`,
            'runtime',
            runtimePosition(event.reason, null, null, null),
        )
        event.preventDefault()
    })

    let result

    try {
        result = Babel.transform(code, {
            presets: ['react'],
            filename: 'playground.jsx',
            sourceFileName: 'playground.jsx',
            sourceMaps: true,
        })
        generatedMap = result.map
    } catch (error) {
        const position = error.loc
            ? originalFilePosition(error.loc.line, error.loc.column + 1)
            : null
        const message = error.message || String(error)
        const duplicate = /Identifier '([^']+)' has already been declared/.exec(
            message.split('\n', 1)[0],
        )
        const related = position && duplicate
            ? findPreviousDeclaration(error, duplicate[1])
            : null

        showError(
            position && duplicate ? duplicate[0] : message,
            'syntax',
            position,
            related,
        )
        return
    }

    // Mantieni il wrapper su una riga: runtimePosition sottrae quella riga.
    const script = document.createElement('script')
    script.textContent = `(function(){\n${result.code}\n})();\n//# sourceURL=playground-user.js`
    document.body.appendChild(script)
})()