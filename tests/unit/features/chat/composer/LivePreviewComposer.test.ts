/**
 * @jest-environment jsdom
 */
import { LivePreviewComposer } from '../../../../../src/features/chat/composer/LivePreviewComposer';

describe('LivePreviewComposer', () => {
  it('wraps long lines to the editor width instead of scrolling horizontally', () => {
    const host = document.createElement('div');
    const composer = new LivePreviewComposer(host, {});

    expect(composer.editorView.contentDOM.classList.contains('cm-lineWrapping')).toBe(true);

    composer.destroy();
  });

  it('skips rebuilding decorations when cursor moves outside decorated spans', () => {
    const host = document.createElement('div');
    const composer = new LivePreviewComposer(host, {
      initialValue: 'plain text first\n\n`inline` here',
    });
    const doc = composer.editorView.state.doc;
    const sliceStringSpy = jest.spyOn(doc.constructor.prototype, 'sliceString');

    try {
      composer.editorView.dispatch({ selection: { anchor: 2 } });
      composer.editorView.dispatch({ selection: { anchor: 6 } });
      expect(sliceStringSpy).not.toHaveBeenCalled();
    } finally {
      sliceStringSpy.mockRestore();
      composer.destroy();
    }
  });
});
