import type { CompletionSource } from '@codemirror/autocomplete'
import { tsAutocomplete, tsFacet } from '@valtown/codemirror-ts'
import { wrap } from 'comlink'
import type { PlaygroundTypeScriptWorker } from './playgroundTypeScript.worker'

export function createTypeScriptCompletion(readSharedSources: () => readonly string[]) {
    const thread = new Worker(new URL('./playgroundTypeScript.worker.ts', import.meta.url), {
        type: 'module',
    })
    const remote = wrap<PlaygroundTypeScriptWorker>(thread)
    const ready = remote.initialize()
    const complete = tsAutocomplete()
    let disposed = false
    let reportedError = false
    let pending: Promise<unknown> = Promise.resolve()


    function reportError(error: unknown) {
        if (!disposed && !reportedError) {
            reportedError = true
            console.error('Autocomplete TypeScript del playground non disponibile', error)
        }
    }

    void ready.catch(reportError)
    thread.addEventListener('error', reportError)

    const source: CompletionSource = (context) => {
        const result = pending.then(async () => {
            if (disposed || context.aborted) return null

            await ready
            if (disposed || context.aborted) return null

            await remote.syncSources(context.state.doc.toString(), readSharedSources())
            if (disposed || context.aborted) return null

            return complete(context)
        }).catch((error: unknown) => {
            reportError(error)
            return null
        })

        // Non alternare la sincronizzazione di una richiesta con i suggerimenti di un'altra.
        pending = result
        return result
    }

    return {
        extension: tsFacet.of({ worker: remote, path: '/playground.tsx' }),
        source,
        destroy() {
            disposed = true
            thread.terminate()
        },
    }
}