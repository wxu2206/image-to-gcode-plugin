import { defaultTreeAdapter, parse, type DefaultTreeAdapterTypes } from 'parse5';

// Parse HTML as a browser does, including script raw text and newline
// normalization. Do not use regular expressions to locate script end tags.
export function inlineWorkspaceScript(source: string): string {
  const scripts: DefaultTreeAdapterTypes.Element[] = [];
  const visit = (node: DefaultTreeAdapterTypes.Node): void => {
    if (defaultTreeAdapter.isElementNode(node) && node.tagName === 'script') scripts.push(node);
    if ('childNodes' in node) node.childNodes.forEach(visit);
  };
  visit(parse(source));
  const script = scripts[0];
  if (scripts.length !== 1 || !script || script.attrs.some(({ name }) => name === 'src')) {
    throw new Error('Expected exactly one inline workspace script.');
  }
  const text = script.childNodes.map((node) => defaultTreeAdapter.isTextNode(node) ? node.value : '').join('');
  if (!text) throw new Error('Expected a nonempty inline workspace script.');
  return text;
}
