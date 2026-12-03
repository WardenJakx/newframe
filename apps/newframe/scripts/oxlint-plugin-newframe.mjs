const MARGIN_PROPERTIES = new Set([
  'margin',
  'marginBlock',
  'marginBlockEnd',
  'marginBlockStart',
  'marginBottom',
  'marginEnd',
  'marginInline',
  'marginInlineEnd',
  'marginInlineStart',
  'marginLeft',
  'marginRight',
  'marginStart',
  'marginTop',
  'marginX',
  'marginY',
  'm',
  'mb',
  'mbe',
  'mbs',
  'me',
  'ml',
  'mr',
  'ms',
  'mt',
  'mx',
  'my'
])

function propertyName(property) {
  if (!property || property.computed) {
    return null
  }
  if (property.key.type === 'Identifier') {
    return property.key.name
  }
  if (property.key.type === 'Literal') {
    return String(property.key.value)
  }
  return null
}

function objectProperty(object, name) {
  if (object?.type !== 'ObjectExpression') {
    return null
  }
  return object.properties.find((property) => property.type === 'Property' && propertyName(property) === name)
}

function directMargins(object) {
  if (object?.type !== 'ObjectExpression') {
    return []
  }
  return object.properties.filter(
    (property) => property.type === 'Property' && MARGIN_PROPERTIES.has(propertyName(property))
  )
}

function recipeMargins(call) {
  const recipe = call.arguments[0]
  if (recipe?.type !== 'ObjectExpression') {
    return []
  }

  const margins = []
  const base = objectProperty(recipe, 'base')
  margins.push(...directMargins(base?.value))

  const variants = objectProperty(recipe, 'variants')?.value
  if (variants?.type === 'ObjectExpression') {
    for (const variant of variants.properties) {
      if (variant.type !== 'Property' || variant.value.type !== 'ObjectExpression') {
        continue
      }
      for (const option of variant.value.properties) {
        if (option.type === 'Property') {
          margins.push(...directMargins(option.value))
        }
      }
    }
  }

  const compounds = objectProperty(recipe, 'compoundVariants')?.value
  if (compounds?.type === 'ArrayExpression') {
    for (const compound of compounds.elements) {
      const css = objectProperty(compound, 'css')
      margins.push(...directMargins(css?.value))
    }
  }

  return margins
}

function calledIdentifier(expression) {
  return expression?.type === 'CallExpression' && expression.callee.type === 'Identifier'
    ? expression.callee.name
    : null
}

function classRecipe(openingElement) {
  const attribute = openingElement.attributes.find(
    (candidate) => candidate.type === 'JSXAttribute' && candidate.name.name === 'className'
  )
  if (attribute?.value?.type !== 'JSXExpressionContainer') {
    return null
  }
  const recipeName = calledIdentifier(attribute.value.expression)
  return recipeName ? { attribute, recipeName } : null
}

function exportedComponentForRoot(jsxElement) {
  let node = jsxElement.parent
  while (
    node &&
    (node.type === 'ParenthesizedExpression' ||
      node.type === 'TSAsExpression' ||
      node.type === 'TSSatisfiesExpression' ||
      node.type === 'ChainExpression')
  ) {
    node = node.parent
  }
  let owner = node
  if (node?.type === 'ReturnStatement') {
    owner = node.parent
    while (owner && !/Function/.test(owner.type) && owner.type !== 'ArrowFunctionExpression') {
      owner = owner.parent
    }
  } else if (node?.type !== 'ArrowFunctionExpression') {
    return null
  }
  if (!owner) {
    return null
  }

  if (owner.type === 'FunctionDeclaration') {
    if (
      owner.parent?.type !== 'ExportNamedDeclaration' &&
      owner.parent?.type !== 'ExportDefaultDeclaration'
    ) {
      return null
    }
    return owner.id?.name ?? 'default export'
  }

  const declarator = owner.parent
  const declaration = declarator?.parent
  const exported = declaration?.parent
  if (
    declarator?.type !== 'VariableDeclarator' ||
    declarator.id.type !== 'Identifier' ||
    declaration?.type !== 'VariableDeclaration' ||
    declaration.kind !== 'const' ||
    (exported?.type !== 'ExportNamedDeclaration' && exported?.type !== 'ExportDefaultDeclaration')
  ) {
    return null
  }
  return declarator.id.name
}

const noComponentRootMargin = {
  meta: {
    type: 'problem',
    docs: { description: 'Require parents to own spacing outside component roots.' },
    schema: [],
    messages: {
      rootMargin: '{{component}} applies {{properties}} through {{recipe}}; its parent must own that spacing.'
    }
  },
  create(context) {
    const recipes = new Map()
    const roots = []

    return {
      VariableDeclarator(node) {
        if (
          node.parent?.type !== 'VariableDeclaration' ||
          node.parent.kind !== 'const' ||
          node.id.type !== 'Identifier' ||
          node.init?.type !== 'CallExpression' ||
          node.init.callee.type !== 'Identifier' ||
          node.init.callee.name !== 'cva'
        ) {
          return
        }
        const margins = recipeMargins(node.init)
        if (margins.length > 0) {
          recipes.set(node.id.name, margins)
        }
      },
      JSXOpeningElement(node) {
        const component = exportedComponentForRoot(node.parent)
        if (!component) {
          return
        }
        const recipe = classRecipe(node)
        if (recipe) {
          roots.push({ component, ...recipe })
        }
      },
      'Program:exit'() {
        for (const root of roots) {
          const margins = recipes.get(root.recipeName)
          if (!margins) {
            continue
          }
          const properties = [...new Set(margins.map(propertyName))].join(', ')
          context.report({
            node: root.attribute,
            messageId: 'rootMargin',
            data: { component: root.component, properties, recipe: root.recipeName }
          })
        }
      }
    }
  }
}

const COMPOSITION_KEYS = new Set(['Enter', 'Escape'])

function isFunction(node) {
  return (
    node.type === 'FunctionDeclaration' ||
    node.type === 'FunctionExpression' ||
    node.type === 'ArrowFunctionExpression'
  )
}

function enclosingFunctions(node) {
  const functions = []
  for (let current = node.parent; current; current = current.parent) {
    if (isFunction(current)) {
      functions.push(current)
    }
  }
  return functions
}

function compositionKey(node) {
  if (!['===', '!==', '==', '!='].includes(node.operator)) {
    return null
  }
  for (const [member, literal] of [
    [node.left, node.right],
    [node.right, node.left]
  ]) {
    if (
      member.type === 'MemberExpression' &&
      !member.computed &&
      member.property.name === 'key' &&
      literal.type === 'Literal' &&
      COMPOSITION_KEYS.has(literal.value)
    ) {
      return literal.value
    }
  }
  return null
}

const imeSafeKeyHandler = {
  meta: {
    type: 'problem',
    docs: { description: 'Require Enter and Escape key handlers to ignore IME composition.' },
    schema: [],
    messages: {
      composing:
        '{{key}} also confirms or cancels IME composition; return early when the event isComposing (React: event.nativeEvent.isComposing).'
    }
  },
  create(context) {
    const checks = []
    const guarded = new Set()

    return {
      BinaryExpression(node) {
        const key = compositionKey(node)
        if (key) {
          checks.push({ key, node })
        }
      },
      MemberExpression(node) {
        if (!node.computed && node.property.name === 'isComposing') {
          for (const fn of enclosingFunctions(node)) {
            guarded.add(fn)
          }
        }
      },
      'Program:exit'() {
        for (const { key, node } of checks) {
          const [handler] = enclosingFunctions(node)
          if (!handler || !guarded.has(handler)) {
            context.report({ node, messageId: 'composing', data: { key } })
          }
        }
      }
    }
  }
}

const NATIVE_ELEMENTS = new Map([
  ['button', '<button> (Button)'],
  ['checkbox', '<input type="checkbox">'],
  ['dialog', '<dialog> (Dialog)'],
  ['link', '<a href> (Link)'],
  ['progressbar', '<progress>'],
  ['radio', '<input type="radio">'],
  ['slider', '<input type="range"> (Range)'],
  ['textbox', '<input> or <textarea>']
])

const preferNativeElement = {
  meta: {
    type: 'problem',
    docs: { description: 'Use the native element instead of re-creating it with an ARIA role.' },
    schema: [],
    messages: {
      native:
        'Use {{element}} instead of role="{{role}}"; the native element brings keyboard, focus and state for free.'
    }
  },
  create(context) {
    return {
      JSXAttribute(node) {
        if (node.name.name !== 'role' || node.value?.type !== 'Literal') {
          return
        }
        const element = NATIVE_ELEMENTS.get(node.value.value)
        if (element) {
          context.report({ node, messageId: 'native', data: { element, role: node.value.value } })
        }
      }
    }
  }
}

// Numbers that are not design values: how a flex child grows or shrinks, and a box's proportions.
const UNITLESS_STYLE_KEYS = new Set(['flex', 'flexGrow', 'flexShrink', 'aspectRatio'])
const COLOR_STYLE_KEY = /color$/i
const COLOR_OR_SIZE_STRING = /^(#|rgba?\(|hsla?\(|-?\d)/

function literalStyleValue(property) {
  const value = property.value
  const name = propertyName(property)
  if (value.type === 'UnaryExpression' && value.operator === '-' && value.argument.type === 'Literal') {
    return typeof value.argument.value === 'number' ? `-${value.argument.value}` : null
  }
  if (value.type !== 'Literal') {
    return null
  }
  if (typeof value.value === 'number') {
    return value.value === 0 || UNITLESS_STYLE_KEYS.has(name) ? null : String(value.value)
  }
  if (typeof value.value === 'string') {
    if (COLOR_STYLE_KEY.test(name ?? '')) {
      return value.value === 'transparent' ? null : value.value
    }
    return COLOR_OR_SIZE_STRING.test(value.value) ? value.value : null
  }
  return null
}

function reportLiteralStyles(context, node) {
  if (!node || typeof node !== 'object') {
    return
  }
  if (node.type === 'Property') {
    const literal = literalStyleValue(node)
    if (literal !== null) {
      context.report({
        node: node.value,
        messageId: 'literal',
        data: { name: propertyName(node) ?? '?', literal }
      })
    }
  }
  for (const key of [
    'properties',
    'value',
    'elements',
    'body',
    'consequent',
    'alternate',
    'expression',
    'argument',
    'left',
    'right'
  ]) {
    const child = node[key]
    if (Array.isArray(child)) {
      child.forEach((entry) => reportLiteralStyles(context, entry))
    } else if (child && typeof child === 'object' && child.type) {
      reportLiteralStyles(context, child)
    }
  }
}

const mobileStyleTokens = {
  meta: {
    type: 'problem',
    docs: { description: 'Phone styles take colours and sizes from the packages/ui tokens, never literals.' },
    schema: [],
    messages: {
      literal:
        '{{name}}: {{literal}} is a literal design value; use a token from ui/theme.ts (packages/ui tokens).'
    }
  },
  create(context) {
    return {
      CallExpression(node) {
        const callee = node.callee
        if (
          callee.type === 'MemberExpression' &&
          callee.object.type === 'Identifier' &&
          callee.object.name === 'StyleSheet' &&
          !callee.computed &&
          callee.property.name === 'create'
        ) {
          reportLiteralStyles(context, node.arguments[0])
        }
      },
      JSXAttribute(node) {
        const name = typeof node.name.name === 'string' ? node.name.name : ''
        if (/(^s|S)tyle$/.test(name) && node.value?.type === 'JSXExpressionContainer') {
          reportLiteralStyles(context, node.value.expression)
        }
      }
    }
  }
}

export default {
  meta: { name: 'newframe', version: '0.0.0' },
  rules: {
    'ime-safe-key-handler': imeSafeKeyHandler,
    'mobile-style-tokens': mobileStyleTokens,
    'no-component-root-margin': noComponentRootMargin,
    'prefer-native-element': preferNativeElement
  }
}
