/**
 * The element tree of the native reader (`native/import/reader`, `tree.rs`) as
 * the part of the DOM that `htmlSegments.ts` and `docxSegments.ts` use. The
 * native app has no DOM. Trees are at most about a hundred elements deep, so
 * recursion is safe.
 */

export const WORD_NAMESPACE = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

/** `[name, attributes, children, look?]`; text is a string. */
export type TreeElement = [string, Record<string, string>, TreeNode[], number?];
export type TreeNode = string | TreeElement;

type Test = { tag: string | null; attribute: string | null; value: string | null };

/** `tag`, `[attr]`, `[attr="value"]`, `tag[attr="value"]`, `*`, comma lists: what the readers ask. */
function parseSelector(selector: string): Test[] {
  return selector.split(",").map((part) => {
    const match = /^\s*([\w:-]+|\*)?(?:\[([\w:-]+)(?:=(?:"([^"]*)"|'([^']*)'|([\w:-]+)))?\])?\s*$/.exec(part);
    if (!match) throw new Error(`Selector not supported: ${part}`);
    const [, tag, attribute, double, single, bare] = match;
    return {
      tag: tag && tag !== "*" ? tag.toUpperCase() : null,
      attribute: attribute ?? null,
      value: double ?? single ?? bare ?? null,
    };
  });
}

export class TreeTextNode {
  readonly nodeType = 3;
  constructor(
    readonly nodeValue: string,
    readonly parentElement: TreeElementNode,
  ) {}
  get textContent(): string {
    return this.nodeValue;
  }
}

export class TreeElementNode {
  readonly nodeType = 1;
  readonly tagName: string;
  readonly localName: string;
  readonly namespaceURI: string | null;
  readonly childNodes: Array<TreeElementNode | TreeTextNode>;
  readonly look: number | undefined;
  nextElementSibling: TreeElementNode | null = null;
  private readonly attributes: Record<string, string>;
  private text: string | null = null;

  constructor(
    source: TreeElement,
    readonly parentElement: TreeElementNode | null,
  ) {
    const [name, attributes, children, look] = source;
    const word = name.startsWith("w:");
    this.tagName = name;
    this.localName = word ? name.slice(2) : name;
    this.namespaceURI = word ? WORD_NAMESPACE : null;
    this.attributes = attributes;
    this.look = look;
    this.childNodes = children.map((child) =>
      typeof child === "string" ? new TreeTextNode(child, this) : new TreeElementNode(child, this),
    );
    let before: TreeElementNode | null = null;
    for (const child of this.childNodes) {
      if (child.nodeType !== 1) continue;
      if (before) before.nextElementSibling = child;
      before = child;
    }
  }

  get firstElementChild(): TreeElementNode | null {
    return this.childNodes.find((c): c is TreeElementNode => c.nodeType === 1) ?? null;
  }

  get textContent(): string {
    this.text ??= this.childNodes.map((c) => c.textContent).join("");
    return this.text;
  }

  getAttribute(name: string): string | null {
    return Object.prototype.hasOwnProperty.call(this.attributes, name) ? this.attributes[name]! : null;
  }

  hasAttribute(name: string): boolean {
    return this.getAttribute(name) !== null;
  }

  getAttributeNS(namespace: string, local: string): string | null {
    return this.getAttribute(namespace === WORD_NAMESPACE ? `w:${local}` : local);
  }

  private matches(tests: Test[]): boolean {
    return tests.some((test) => {
      if (test.tag && this.tagName.toUpperCase() !== test.tag) return false;
      if (!test.attribute) return true;
      const value = this.getAttribute(test.attribute);
      return value !== null && (test.value === null || value === test.value);
    });
  }

  closest(selector: string): TreeElementNode | null {
    const tests = parseSelector(selector);
    for (let at: TreeElementNode | null = this; at; at = at.parentElement) {
      if (at.matches(tests)) return at;
    }
    return null;
  }

  querySelectorAll(selector: string): TreeElementNode[] {
    const tests = parseSelector(selector);
    const out: TreeElementNode[] = [];
    const walk = (el: TreeElementNode) => {
      for (const child of el.childNodes) {
        if (child.nodeType !== 1) continue;
        if (child.matches(tests)) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }

  querySelector(selector: string): TreeElementNode | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  contains(other: TreeElementNode): boolean {
    for (let at: TreeElementNode | null = other; at; at = at.parentElement) {
      if (at === this) return true;
    }
    return false;
  }
}

/** A parsed document from its root element. */
export function treeDocument(root: TreeElement) {
  const documentElement = new TreeElementNode(root, null);
  const all = (selector: string) => {
    const found = documentElement.querySelectorAll(selector);
    return documentElement.closest(selector) ? [documentElement, ...found] : found;
  };
  return {
    documentElement,
    body: documentElement.childNodes.find(
      (c): c is TreeElementNode => c.nodeType === 1 && c.tagName === "BODY",
    ) ?? null,
    querySelectorAll: all,
    querySelector: (selector: string) => all(selector)[0] ?? null,
    getElementsByTagName: (_name: string): TreeElementNode[] => [],
  };
}
