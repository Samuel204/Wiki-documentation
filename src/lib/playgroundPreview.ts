const REACT_CDN = 'https://cdnjs.cloudflare.com/ajax/libs/react/18.2.0/umd/react.production.min.js'
const REACT_DOM_CDN = 'https://cdnjs.cloudflare.com/ajax/libs/react-dom/18.2.0/umd/react-dom.production.min.js'
const BABEL_CDN = 'https://cdnjs.cloudflare.com/ajax/libs/babel-standalone/7.24.0/babel.min.js'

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

/** Serializza dati senza permettere la chiusura del tag script. */
function toScriptString(value: unknown): string {
    const json = JSON.stringify(value)
    if (json === undefined) throw new TypeError('Valore non serializzabile')

    return json
        .replace(/</g, '\\u003c')
        .replace(/\u2028/g, '\\u2028')
        .replace(/\u2029/g, '\\u2029')
}

export interface ExtraFile {
    id: string
    name: string
    code: string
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
        // Separa le istruzioni e mantiene distinti gli intervalli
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

    return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' https://cdnjs.cloudflare.com; style-src 'unsafe-inline'; img-src * data:; connect-src https://cdnjs.cloudflare.com;">
<style>
  body{margin:0;font-family:sans-serif;color:#e6edf3;background:#0d1117;}
  #err-overlay{position:fixed;inset:0;background:#2a1214;color:#ff9b93;padding:16px;font-family:monospace;font-size:12px;white-space:pre-wrap;overflow:auto;display:none;}
</style>
<script src="${REACT_CDN}" crossorigin="anonymous"></script>
<script src="${REACT_DOM_CDN}" crossorigin="anonymous"></script>
<script src="${BABEL_CDN}" crossorigin="anonymous"></script>
</head>
<body>
<div id="root"></div>
<div id="err-overlay"></div>
<script>
(function(){
  var runToken = ${toScriptString(runToken)};
  var files = ${toScriptString(ranges)};
  var code = ${toScriptString(fullCode)};
  var generatedMap = null;
  var lastLoggedError = null;

  function send(payload){
        parent.postMessage(Object.assign({
          __pg: true,
          runToken: runToken
        }, payload), '*');
      }

      // Safari/Firefox non includono "Nome: messaggio" in error.stack.
      function describeError(error){
        if(!(error instanceof Error)) return String(error);

        var head = (error.name || 'Error') + ': ' + error.message;
        var stack = typeof error.stack === 'string' ? error.stack : '';

        if(!stack) return head;
        return stack.indexOf(error.message) >= 0 ? stack : head + '\\n' + stack;
      }

      function serialize(args){
        return Array.prototype.map.call(args, function(value){
          if(typeof value === 'string') return value;
          if(value instanceof Error) return describeError(value);

      try {
        var json = JSON.stringify(value);
        return json === undefined ? String(value) : json;
      } catch(error) {
        return String(value);
      }
    }).join(' ');
  }

  ['log', 'info', 'warn', 'error'].forEach(function(level){
    var original = console[level];

    console[level] = function(){
      if(level === 'error'){
        // React logga qui l'errore reale prima di rilanciarlo dal CDN.
        for(var i = 0; i < arguments.length; i++){
          if(arguments[i] instanceof Error) lastLoggedError = arguments[i];
        }
      }

      send({
        type: level === 'error' || level === 'warn' ? 'error' : 'log',
        phase: 'console',
        message: serialize(arguments)
      });

      if(original) original.apply(console, arguments);
    };
  });

  function originalFilePosition(line, col){
    for(var i = 0; i < files.length; i++){
      var file = files[i];

      if(line >= file.startLine && line <= file.endLine){
        return {
          fileId: file.id,
          fileName: file.name,
          line: line - file.startLine + 1,
          col: col
        };
      }
    }

    return null;
  }

  // Decodifica un segmento Base64 VLQ della source map.
  function decodeSegment(segment){
    var alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    var values = [];
    var value = 0;
    var shift = 0;

    for(var i = 0; i < segment.length; i++){
      var digit = alphabet.indexOf(segment.charAt(i));
      if(digit < 0) return null;

      value += (digit & 31) * Math.pow(2, shift);

      if(digit & 32){
        shift += 5;
      } else {
        var negative = value % 2 === 1;
        var magnitude = Math.floor(value / 2);
        values.push(negative ? -magnitude : magnitude);
        value = 0;
        shift = 0;
      }
    }

    return shift === 0 ? values : null;
  }

  function mappedPosition(generatedLine, generatedCol){
    if(!generatedMap || generatedLine < 1 || generatedCol < 1) return null;

    var lines = generatedMap.mappings.split(';');
    if(generatedLine > lines.length) return null;

    var source = 0;
    var originalLine = 0;
    var originalCol = 0;
    var candidate = null;

    for(var lineIndex = 0; lineIndex < generatedLine; lineIndex++){
      var segments = lines[lineIndex].split(',');
      var generatedColumn = 0;

      for(var i = 0; i < segments.length; i++){
        if(!segments[i]) continue;

        var fields = decodeSegment(segments[i]);
        if(!fields || fields.length === 0) return null;

        generatedColumn += fields[0];

        if(fields.length >= 4){
          source += fields[1];
          originalLine += fields[2];
          originalCol += fields[3];
        }

        if(lineIndex === generatedLine - 1){
          if(generatedColumn > generatedCol - 1) break;

          candidate = fields.length >= 4 && source === 0
            ? { line: originalLine + 1, col: originalCol + 1 }
            : null;
        }
      }
    }

    return candidate
      ? originalFilePosition(candidate.line, candidate.col)
      : null;
  }

  function runtimePosition(error, source, line, col){
    var stack = error && typeof error.stack === 'string' ? error.stack : '';
    var match = stack.match(/playground-user\\.js:(\\d+):(\\d+)/);

    if(match){
      // La prima riga appartiene alla funzione wrapper aggiunta sotto.
      var fromStack = mappedPosition(Number(match[1]) - 1, Number(match[2]));
      if(fromStack) return fromStack;
    }

    if(
      typeof source === 'string'
      && /playground-user\\.js$/.test(source)
      && Number.isInteger(line)
      && Number.isInteger(col)
    ){
      var fromEvent = mappedPosition(line - 1, col);
      if(fromEvent) return fromEvent;
    }

    // Fallback (es. Safari ignora sourceURL): per i ReferenceError
    // cerca nel sorgente il primo uso dell'identificatore non dichiarato.
    return undeclaredIdentifierPosition(error);
  }

  function undeclaredIdentifierPosition(error){
    if(!error || error.name !== 'ReferenceError') return null;

    var found = /Can't find variable: ([\\w$]+)/.exec(error.message)
      || /^([\\w$]+) is not defined/.exec(error.message);
    if(!found) return null;

    var name = found[1];

    try {
      var ast = Babel.packages.parser.parse(code, {
        sourceType: 'module',
        plugins: ['jsx'],
        errorRecovery: true
      });
      var traverse = Babel.packages.traverse.default || Babel.packages.traverse;
      var loc = null;

      traverse(ast, {
        Identifier: function(path){
          if(
            !loc
            && path.node.name === name
            && path.isReferencedIdentifier()
            && !path.scope.hasBinding(name)
          ){
            loc = path.node.loc.start;
            path.stop();
          }
        }
      });

      if(loc) return originalFilePosition(loc.line, loc.column + 1);
    } catch(lookupError) {
      // Ripiega sulla ricerca testuale.
    }

    var lines = code.split('\\n');
    var pattern = new RegExp('(^|[^\\\\w$.])' + name.replace(/\\$/g, '\\\\$') + '(?![\\\\w$])');

    for(var i = 0; i < lines.length; i++){
      var hit = pattern.exec(lines[i]);
      if(hit) return originalFilePosition(i + 1, hit.index + hit[1].length + 1);
    }

    return null;
  }

  function findPreviousDeclaration(error, name){
    if(!error.loc || !Babel.packages) return null;

    try {
      var ast = Babel.packages.parser.parse(code, {
        sourceType: 'module',
        plugins: ['jsx'],
        errorRecovery: true
      });
      var types = Babel.packages.types;
      var first = null;
      var duplicateFound = false;

      ast.program.body.forEach(function(statement){
        // Cerca solo const e let al livello principale, anche destrutturate.
        if(
          statement.type !== 'VariableDeclaration'
          || (statement.kind !== 'const' && statement.kind !== 'let')
        ) return;

        statement.declarations.forEach(function(declaration){
          var bindings = types.getBindingIdentifiers(declaration.id, true);
          if(!Object.prototype.hasOwnProperty.call(bindings, name)) return;

          bindings[name].forEach(function(binding){
            if(!binding.loc) return;

            var start = binding.loc.start;

            if(start.line === error.loc.line && start.column === error.loc.column){
              duplicateFound = true;
            } else if(!first && (
              start.line < error.loc.line
              || (start.line === error.loc.line && start.column < error.loc.column)
            )){
              first = start;
            }
          });
        });
      });

      return duplicateFound && first
        ? originalFilePosition(first.line, first.column + 1)
        : null;
    } catch(lookupError) {
      // Se il parser non recupera l'AST, segnala solo la posizione di Babel.
      return null;
    }
  }

  function showError(message, phase, position, related){
    var where = position
      ? ' (' + position.fileName + ':' + position.line + ':' + position.col + ')'
      : '';
    var origin = related
      ? '\\nPrima dichiarazione: ' + related.fileName + ':' + related.line + ':' + related.col
      : '';

    // Nell'overlay nasconde i frame interni di React/Babel caricati dal CDN.
    var visible = String(message)
      .split('\\n')
      .filter(function(line){ return line.indexOf('cdnjs.cloudflare.com') < 0; })
      .join('\\n');

    var overlay = document.getElementById('err-overlay');
    overlay.style.display = 'block';
    overlay.textContent = 'Errore' + where + ':\\n' + visible + origin;

    send(Object.assign({
      type: 'error',
      phase: phase,
      message: String(message)
    }, position || {}, related ? { related: related } : {}));
  }

  window.addEventListener('error', function(event){
    // "Script error." = errore oscurato dal browser: usa quello loggato da React.
    var error = event.error || lastLoggedError;
    lastLoggedError = null;

    showError(
      error
        ? describeError(error)
        : event.message || 'Errore di esecuzione',
      'runtime',
      runtimePosition(error, event.filename, event.lineno, event.colno)
    );
    event.preventDefault();
  });

  window.addEventListener('unhandledrejection', function(event){
    var reason = event.reason;

    showError(
      'Promise non gestita: ' + describeError(reason),
      'runtime',
      runtimePosition(reason, null, null, null)
    );
    event.preventDefault();
  });

  var result;

  try {
    result = Babel.transform(code, {
      presets: ['react'],
      filename: 'playground.jsx',
      sourceFileName: 'playground.jsx',
      sourceMaps: true
    });
    generatedMap = result.map;
  } catch(error) {
    var position = error.loc
      ? originalFilePosition(error.loc.line, error.loc.column + 1)
      : null;

    var message = error.message || String(error);
    var duplicate = /Identifier '([^']+)' has already been declared/.exec(
      message.split('\\n', 1)[0]
    );
    var related = position && duplicate
      ? findPreviousDeclaration(error, duplicate[1])
      : null;

    // Per i duplicati mostra le coordinate dell'editor, non quelle concatenate.
    showError(
      position && duplicate ? duplicate[0] : message,
      'syntax',
      position,
      related
    );
    return;
  }

  // Un vero script con sourceURL evita gli offset di new Function.
  var script = document.createElement('script');
  script.textContent = '(function(){\\n'
    + result.code
    + '\\n})();\\n//# sourceURL=playground-user.js';
  document.body.appendChild(script);
})();
</script>
</body>
</html>`;
}