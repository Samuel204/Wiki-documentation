import { useEffect, useRef, useState, type RefObject } from 'react'
import { FileIcon } from './icons'

interface DocumentOutlineProps {
    bodyRef: RefObject<HTMLDivElement | null>
    title: string
    onNavigate: () => void
}

interface OutlineHeading {
    id: string
    title: string
    element: HTMLHeadingElement
}

interface SearchBlock {
    text: string
    element: HTMLElement
}

function readSearchText(node: Node): string {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? ''
    if (!(node instanceof Element)) return ''
    if (node.matches('.code-example-header, [hidden], script, style, svg')) return ''

    const text = Array.from(node.childNodes, readSearchText).join('')
    return node.matches('br, p, li, tr, td, th, div, .code-line')
        ? ` ${text} `
        : text
}

// Tempo in cui lo scroll-spy resta sospeso dopo un click sull'indice.
const NAVIGATION_LOCK_MS = 250

export function DocumentOutline({
                                    bodyRef,
                                    title,
                                    onNavigate,
                                }: DocumentOutlineProps) {
    const [headings, setHeadings] = useState<OutlineHeading[]>([])
    const [search, setSearch] = useState('')
    const [searchBlocks, setSearchBlocks] = useState<SearchBlock[] | null>(null)
    const [searchTarget, setSearchTarget] = useState<HTMLElement | null>(null)
    const [activeId, setActiveId] = useState('')
    const navigationFrame = useRef<number | null>(null)
    const navigationLockUntil = useRef(0)

    useEffect(() => {
        const body = bodyRef.current
        if (!body) {
            return
        }

        let readFrame = 0
        let activeFrame = 0
        let elements: HTMLHeadingElement[] = []

        function updateActive() {
            activeFrame = 0

            if (!body) {
                return
            }

            // Durante lo scroll avviato da un click non sovrascrivere la scelta.
            if (performance.now() < navigationLockUntil.current) {
                return
            }

            const top = body.getBoundingClientRect().top + 32
            let active = elements[0]

            for (const element of elements) {
                if (element.getBoundingClientRect().top > top) {
                    break
                }
                active = element
            }

            setActiveId(active?.id ?? '')
        }

        function scheduleActive() {
            if (!activeFrame) {
                activeFrame = window.requestAnimationFrame(updateActive)
            }
        }

        // Durante la navigazione rinnova il lock ad ogni frame di scroll.
        function handleScroll() {
            if (performance.now() < navigationLockUntil.current) {
                navigationLockUntil.current = performance.now() + NAVIGATION_LOCK_MS
            }
            scheduleActive()
        }

        function readHeadings() {
            readFrame = 0

            if (!body) {
                return
            }

            const preview = body.querySelector('.document-content')
            setSearchBlocks(preview
                ? Array.from(preview.children)
                    .filter((element) => element instanceof HTMLElement)
                    .flatMap((element) => element instanceof HTMLTableElement
                        ? Array.from(element.rows).flatMap((row) => Array.from(row.cells))
                        : [element],
                    )
                    .map((element) => ({
                        element,
                        text: readSearchText(element).replace(/\s+/g, ' ').trim(),
                    }))
                    .filter(({ text }) => text.length > 0)
                : null,
            )

            const candidates = Array.from(
                body.querySelectorAll<HTMLHeadingElement>(
                    '.document-content h1, .document-content h2',
                ),
            ).filter((element) => !element.closest('pre'))

            // Solo sezioni principali: h2, oppure h1 come fallback.
            const sections = candidates.filter(
                (element) => element.tagName === 'H2',
            )

            elements = sections.length
                ? sections
                : candidates.filter((element) => element.tagName === 'H1')

            const usedIds = new Set(
                Array.from(body.querySelectorAll<HTMLElement>('[id]'))
                    .map((element) => element.id),
            )

            const next = elements.map((element, index): OutlineHeading => {
                if (!element.id) {
                    const base = `wiki-outline-${index + 1}`
                    let id = base
                    let suffix = 2

                    while (usedIds.has(id)) {
                        id = `${base}-${suffix++}`
                    }

                    element.id = id
                    usedIds.add(id)
                }

                return {
                    id: element.id,
                    title: element.textContent?.trim() || 'Sezione senza titolo',
                    element,
                }
            })

            setHeadings(next)
            scheduleActive()
        }

        function scheduleRead() {
            if (!readFrame) {
                readFrame = window.requestAnimationFrame(readHeadings)
            }
        }

        const observer = new MutationObserver(scheduleRead)
        observer.observe(body, {
            childList: true,
            subtree: true,
            characterData: true,
        })

        scheduleRead()
        body.addEventListener('scroll', handleScroll, { passive: true })
        window.addEventListener('resize', scheduleActive)

        return () => {
            observer.disconnect()
            window.cancelAnimationFrame(readFrame)
            window.cancelAnimationFrame(activeFrame)
            body.removeEventListener('scroll', handleScroll)
            window.removeEventListener('resize', scheduleActive)
        }
    }, [bodyRef])

    useEffect(() => {
        return () => {
            if (navigationFrame.current !== null) {
                window.cancelAnimationFrame(navigationFrame.current)
            }
        }
    }, [])

    useEffect(() => {
        if (!searchTarget || !searchBlocks?.some(({ element }) => element === searchTarget)) return

        searchTarget.setAttribute('data-outline-search-target', '')
        return () => searchTarget.removeAttribute('data-outline-search-target')
    }, [searchTarget, searchBlocks])

    function navigate(element: HTMLElement, headingId?: string) {
        onNavigate()
        setSearchTarget(headingId === undefined ? element : null)
        if (headingId) setActiveId(headingId)

        if (navigationFrame.current !== null) {
            window.cancelAnimationFrame(navigationFrame.current)
        }

        // Su mobile attende che il documento torni visibile.
        navigationFrame.current = window.requestAnimationFrame(() => {
            navigationFrame.current = null

            if (headingId) {
                navigationLockUntil.current = performance.now() + NAVIGATION_LOCK_MS
            }

            const body = bodyRef.current
            if (!body || !body.contains(element)) return

            const targetRect = element.getBoundingClientRect()
            const bodyRect = body.getBoundingClientRect()
            const offset = headingId === undefined
                ? Math.max(24, (bodyRect.height - targetRect.height) / 2)
                : 24
            const top = body.scrollTop + targetRect.top - bodyRect.top - offset

            body.scrollTo({
                top: Math.max(0, top),
                behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches
                    ? 'instant'
                    : 'smooth',
            })

            if (!element.hasAttribute('tabindex')) {
                element.setAttribute('tabindex', '-1')
            }
            element.focus({ preventScroll: true })
        })
    }

    const query = search.trim().replace(/\s+/g, ' ')
    const pattern = query
        ? new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'iu')
        : null

    const results = pattern
        ? (searchBlocks ?? []).flatMap(({ text, element }, index) => {
            const match = pattern.exec(text)
            if (!match) return []

            const matchEnd = match.index + match[0].length
            const start = Math.max(0, match.index - 25)
            const end = Math.min(text.length, matchEnd + 35)

            return [{
                id: `result-${index}`,
                element,
                excerpt: {
                    before: `${start > 0 ? '…' : ''}${text.slice(start, match.index)}`,
                    match: match[0],
                    after: `${text.slice(matchEnd, end)}${end < text.length ? '…' : ''}`,
                },
            }]
        })
        : []

    const items = query
        ? results
        : headings.map((heading) => ({ ...heading, excerpt: null }))

    return (
        <>
            <label className="search-field">
                <span className="sr-only">Cerca nel documento</span>
                <input
                    type="search"
                    value={search}
                    placeholder="Cerca nel documento..."
                    disabled={searchBlocks === null}
                    onChange={(event) => {
                        setSearch(event.target.value)
                        setSearchTarget(null)
                    }}
                />
            </label>

            <nav
                className="outline-container"
                aria-label={query ? 'Risultati nel documento' : 'Indice del documento'}
            >
                <div className="document-outline">
                    <div className="outline-document" title={title}>
                        <FileIcon />
                        <span>{title}</span>
                    </div>

                    {query && (
                        <p className="outline-search-status" role="status">
                            {searchBlocks === null
                                ? 'Apri l’anteprima per cercare nel documento.'
                                : results.length === 0
                                    ? 'Nessun risultato in questo documento.'
                                    : results.length === 1
                                        ? '1 risultato'
                                        : `${results.length} risultati`}
                        </p>
                    )}

                    {items.length > 0 ? (
                        <ul className="outline-branches">
                            {items.map((item) => {
                                const { id, element, excerpt } = item
                                const isActive = query
                                    ? searchTarget === element
                                    : activeId === id

                                return (
                                    <li className="outline-node" key={id}>
                                        <div className={`outline-row${isActive ? ' active' : ''}`}>
                                            <button
                                                className="outline-link"
                                                type="button"
                                                aria-current={isActive ? 'location' : undefined}
                                                onClick={() => navigate(element, query ? undefined : id)}
                                            >
                                                <span>
                                                    {excerpt
                                                        ? <>{excerpt.before}<mark className="outline-search-match">{excerpt.match}</mark>{excerpt.after}</>
                                                        : 'title' in item ? item.title : null}
                                                </span>
                                            </button>
                                        </div>
                                    </li>
                                )
                            })}
                        </ul>
                    ) : !query && (
                        <p className="sidebar-empty">
                            {searchBlocks === null
                                ? 'Apri l’anteprima per cercare nel documento.'
                                : 'Nessun titolo principale disponibile nell’anteprima.'}
                        </p>
                    )}
                </div>
            </nav>
        </>
    )
}