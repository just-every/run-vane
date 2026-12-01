import { parse } from '@babel/parser'
import type { ArrowFunctionExpression, Expression, FunctionDeclaration, FunctionExpression, Node, Program, ReturnStatement } from '@babel/types'
import { createTwoFilesPatch } from 'diff'

const maxBytes = 500_000
const safeRoots = new Set(['article', 'aside', 'body', 'div', 'footer', 'head', 'header', 'main', 'section'])
const ambiguous = 'Use a default-exported React component with one unconditional JSX container or fragment. The insertion point is ambiguous or unsupported.'
type Component = ArrowFunctionExpression | FunctionDeclaration | FunctionExpression

function isComponent(node: Node | null | undefined): node is Component {
  return node?.type === 'ArrowFunctionExpression' || node?.type === 'FunctionDeclaration' || node?.type === 'FunctionExpression'
}

function walk(node: Node, visit: (node: Node) => boolean | void) {
  if (visit(node) === false) return
  for (const value of Object.values(node)) {
    for (const child of Array.isArray(value) ? value : [value]) {
      if (child && typeof child === 'object' && typeof child.type === 'string') walk(child, visit)
    }
  }
}

function defaultComponent(program: Program): Component | undefined {
  const exported = program.body.find(node => node.type === 'ExportDefaultDeclaration')?.declaration
  if (isComponent(exported)) return exported
  if (exported?.type !== 'Identifier') return
  for (const node of program.body) {
    const declaration = node.type === 'ExportNamedDeclaration' ? node.declaration : node
    if (declaration?.type === 'FunctionDeclaration' && declaration.id?.name === exported.name) return declaration
    if (declaration?.type !== 'VariableDeclaration' || declaration.kind !== 'const') continue
    const binding = declaration.declarations.find(item => item.id.type === 'Identifier' && item.id.name === exported.name)
    if (isComponent(binding?.init)) return binding.init
  }
}

function rootExpression(component: Component): Expression | undefined {
  if (component.body.type !== 'BlockStatement') return component.body
  const returns: ReturnStatement[] = []
  walk(component.body, node => {
    if (isComponent(node) || node.type === 'ObjectMethod' || node.type === 'ClassMethod' || node.type === 'ClassPrivateMethod') return false
    if (node.type === 'ReturnStatement') returns.push(node)
  })
  const [onlyReturn] = returns
  if (returns.length === 1 && onlyReturn && component.body.body.includes(onlyReturn)) return onlyReturn.argument ?? undefined
}

function insertionPoint(program: Program): number {
  // A configured or recognizably native script may already be present in source
  // even though the scanned HTML did not contain it.
  const existingTracker = (node: Node) =>
    (node.type === 'StringLiteral' && /(?:^|\/)vane\.js(?:[?#]|$)/i.test(node.value)) ||
    (node.type === 'TemplateElement' && /\/vane\.js\b/i.test(node.value.raw)) ||
    (node.type === 'JSXAttribute' && node.name.type === 'JSXIdentifier' && ['data-site', 'data-api'].includes(node.name.name))
  let foundTracker = false
  walk(program, node => {
    if (!foundTracker) foundTracker = existingTracker(node)
    return !foundTracker
  })
  if (foundTracker) throw Error('This file may already contain a tracker. Review the existing setup before adding another script.')

  const component = defaultComponent(program)
  const root = component && !component.generator && rootExpression(component)
  if (root && root.type === 'JSXFragment' && root.closingFragment.start != null) return root.closingFragment.start
  if (root && root.type === 'JSXElement' && root.openingElement.name.type === 'JSXIdentifier' &&
      safeRoots.has(root.openingElement.name.name) && root.closingElement?.start != null) {
    const hasContentProps = root.openingElement.attributes.some(attribute =>
      attribute.type === 'JSXSpreadAttribute' || (attribute.name.type === 'JSXIdentifier' &&
        (attribute.name.name === 'children' || attribute.name.name === 'dangerouslySetInnerHTML')))
    if (hasContentProps) throw Error('The container must accept JSX children. Choose a container without a children prop, dangerouslySetInnerHTML or spread attributes.')
    return root.closingElement.start
  }
  throw Error(ambiguous)
}

function patchPath(path: string, name: string) {
  const segments = path.split('/')
  if (segments.at(-1) !== name || path.length > 300 || !segments.every(segment => /^[\w[\]()@-][\w[\]()@.-]*$/.test(segment))) {
    throw Error('Enter a path relative to your repository root that ends with the selected file name.')
  }
}

function addScript(source: string, at: number, src: string, siteId: string, countSignals: boolean) {
  const lineStart = source.lastIndexOf('\n', at - 1) + 1
  const indentation = source.slice(lineStart, at)
  const lineEnding = source.includes('\r\n') ? '\r\n' : '\n'
  const script = `<script defer src={${JSON.stringify(src)}} data-site={${JSON.stringify(siteId)}}${countSignals ? ' data-count-signals=""' : ''} />`
  const insert = /^[\t ]*$/.test(indentation) ? '  ' + script + lineEnding + indentation : script
  return source.slice(0, at) + insert + source.slice(at)
}

self.addEventListener('message', async (event: MessageEvent<{file: File; path: string; src: string; siteId: string; countSignals: boolean}>) => {
  const { file, path, src, siteId, countSignals } = event.data
  try {
    if (!file.name.endsWith('.tsx') || file.size > maxBytes) throw Error('Choose a .tsx file no larger than 500 KB.')
    patchPath(path, file.name)
    let source: string
    let program: Program
    try {
      source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer())
      program = parse(source, { sourceType: 'module', plugins: ['typescript', 'jsx'] }).program
    } catch {
      throw Error('This file could not be read as UTF-8 TypeScript JSX.')
    }
    const repaired = addScript(source, insertionPoint(program), src, siteId, countSignals)
    const patch = createTwoFilesPatch(`a/${path}`, `b/${path}`, source, repaired, '', '')
    self.postMessage({ patch })
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : 'The patch could not be prepared.' })
  }
})
