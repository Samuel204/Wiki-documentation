import { createWorker } from '@valtown/codemirror-ts/worker'
import { createSystem, createVirtualTypeScriptEnvironment } from '@typescript/vfs'
import { expose } from 'comlink'
import ts from 'typescript'
import reactTypes from '../../../node_modules/playground-react-types/index.d.ts?raw'
import reactGlobalTypes from '../../../node_modules/playground-react-types/global.d.ts?raw'
import reactDomTypes from '../../../node_modules/playground-react-dom-types/index.d.ts?raw'
import reactDomClientTypes from '../../../node_modules/playground-react-dom-types/client.d.ts?raw'
import propTypes from '../../../node_modules/playground-prop-types/index.d.ts?raw'
import cssTypes from '../../../node_modules/csstype/index.d.ts?raw'

const libs = import.meta.glob<string>(
    [
        '/node_modules/typescript/lib/lib.es*.d.ts',
        '/node_modules/typescript/lib/lib.dom*.d.ts',
        '/node_modules/typescript/lib/lib.decorators*.d.ts',
    ],
    { eager: true, query: '?raw', import: 'default' },
)

const globalsPath = '/playground-globals.d.ts'
const reactPath = '/node_modules/@types/react/index.d.ts'
const files = new Map<string, string>([
    ...Object.entries(libs).map(([path, text]): [string, string] => [
        path.replace('/node_modules/typescript/lib/', '/'),
        text,
    ]),
    [reactPath, reactTypes],
    ['/node_modules/@types/react/global.d.ts', reactGlobalTypes],
    ['/node_modules/@types/react-dom/index.d.ts',
        reactDomTypes.replace(/export as namespace ReactDOM\s*;?/, '')],
    ['/node_modules/@types/react-dom/client.d.ts', reactDomClientTypes],
    ['/node_modules/@types/prop-types/index.d.ts', propTypes],
    ['/node_modules/csstype/index.d.ts', cssTypes],
    [globalsPath, `
        declare const ReactDOM: typeof import('react-dom') & typeof import('react-dom/client');
    `],
])

const env = Promise.resolve().then(() =>
    createVirtualTypeScriptEnvironment(createSystem(files), [reactPath, globalsPath], ts, {
        target: ts.ScriptTarget.ES2022,
        lib: ['lib.es2022.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'],
        module: ts.ModuleKind.ESNext,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
        moduleDetection: ts.ModuleDetectionKind.Legacy,
        jsx: ts.JsxEmit.React,
        allowUmdGlobalAccess: true,
        skipLibCheck: true,
        types: [],
    }),
)

const worker = createWorker({ env })
const editorPath = '/playground.tsx'
const snapshots = new Map<string, string>()
let sharedCount = 0

function sharedPath(index: number) {
    return `/playground-shared-${index}.tsx`
}

const api = {
    ...worker,
    async syncSources(current: string, shared: readonly string[]) {
        const project = await env

        function update(path: string, text: string) {
            if (snapshots.get(path) === text) return
            if (snapshots.has(path)) project.updateFile(path, text)
            else project.createFile(path, text)
            snapshots.set(path, text)
        }

        update(editorPath, current)

        for (const [index, text] of shared.entries()) {
            update(sharedPath(index), text)
        }

        // Una scheda rimossa non deve continuare a suggerire i suoi simboli.
        for (let index = shared.length; index < sharedCount; index++) {
            update(sharedPath(index), '')
        }

        sharedCount = shared.length
    },
}

expose(api)
export type PlaygroundTypeScriptWorker = typeof api