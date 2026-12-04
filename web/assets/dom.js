// Builds page elements. Text is always inserted as text (never as HTML), so a candidate
// who types <script> in their CV just sees those characters on screen.
//
//   el('a', { href: '#/jobs', class: 'card' }, 'Open jobs', el('span', {}, '3'))
//
// Attribute rules: on* with a function = event listener; `value` / `checked` / `selected` /
// `disabled` are set as properties; null, undefined and false are skipped.

const PROPS = new Set(['value', 'checked', 'selected', 'disabled']);

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
    else if (PROPS.has(k)) node[k] = v;
    else if (k === 'class') node.className = v;
    else node.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    node.append(c instanceof Node ? c : String(c));
  }
  return node;
}

export function clear(node) {
  node.replaceChildren();
  return node;
}

export function show(node, ...children) {
  node.replaceChildren(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
}

export function messageBox(kind, title, lines = []) {
  return el('div', { class: `msg msg-${kind}`, role: kind === 'error' ? 'alert' : 'status' },
    el('strong', {}, title),
    lines.length ? el('ul', {}, lines.map((l) => el('li', {}, l))) : null);
}
