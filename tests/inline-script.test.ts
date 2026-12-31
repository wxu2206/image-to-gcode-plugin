import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inlineWorkspaceScript } from '../scripts/inline-script.ts';

test('extracts browser-normalized raw script text and malformed closing tags', () => {
  for (const end of ['</script>', '</SCRIPT >', '</script\t\n bar>', '</script bar=">">']) {
    assert.equal(inlineWorkspaceScript('<!-- <script>decoy</script> --><script>const x = "<a>";\r\nconst y = "&amp;";' + end), 'const x = "<a>";\nconst y = "&amp;";');
  }
});

test('fails closed on more than one script, external scripts or missing script content', () => {
  for (const html of ['<script>x</script><script>y</script>', '<script src="x">content</script>', '<script></script>', '<p>no script</p>']) {
    assert.throws(() => inlineWorkspaceScript(html), /Expected/);
  }
});
