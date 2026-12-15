import { describe, expect, it } from 'vitest';
import { previewByDefault, richDocument, richKind } from './RichBlock';
import { toolVisual } from './ToolVisual';

describe('universal diagram blocks', () => {
  it('picks a renderer from the fence language', () => {
    expect(richKind('mermaid', 'graph TD; A-->B')).toBe('mermaid');
    expect(richKind('svg', '<svg/>')).toBe('svg');
    expect(richKind('xml', '<?xml version="1.0"?>\n<svg viewBox="0 0 1 1"></svg>')).toBe('svg');
    expect(richKind('xml', '<note/>')).toBeNull();
    expect(richKind('threejs', 'new THREE.Scene()')).toBe('three');
    expect(richKind('ts', 'const a = 1')).toBeNull();
  });
  it('previews pages but leaves html snippets as code', () => {
    expect(previewByDefault('html', '<span>hi</span>')).toBe(false);
    expect(previewByDefault('html', '<!doctype html><body>x</body>')).toBe(true);
    expect(previewByDefault('mermaid', 'graph TD')).toBe(true);
  });
  it('escapes mermaid source and closes script injection in three blocks', () => {
    expect(richDocument('mermaid', 'A-->B<script>')).toEqual({ html: expect.stringContaining('A--&gt;B&lt;script&gt;'), runtime: 'mermaid' });
    expect(richDocument('three', 'x="</script><b>"').html).not.toContain('</script><b>');
    expect(richDocument('html', '<script>new THREE.Scene()</script>').runtime).toBe('three');
  });
});

describe('Ally drawing tools inline', () => {
  it('shows study_diagram and visual_tutor_draw cards', () => {
    expect(toolVisual({ name: 'mcp__ally_chats__study_diagram', status: 'success', parameters: { title: 'Cells', html: '<svg/>', runtime: 'mermaid' } }))
      .toEqual({ kind: 'diagram', title: 'Cells', html: '<svg/>', runtime: 'mermaid' });
    expect(toolVisual({ name: 'ally_chats.visual_tutor_draw', status: 'success', parameters: { step: { title: 'Loop', diagram: { html: '<p/>', height: 300 } } } }))
      .toMatchObject({ kind: 'diagram', title: 'Loop', height: 300 });
    expect(toolVisual({ name: 'mcp__ally_chats__study_diagram', status: 'error', parameters: { html: '<svg/>' } })).toBeNull();
  });
  it('links study_manim jobs from their result', () => {
    const result = JSON.stringify({ id: 'job1', state: 'rendering', spec: { title: 'Waves' } });
    expect(toolVisual({ name: 'mcp__ally_chats__study_manim', status: 'success', parameters: { action: 'start' } }, result))
      .toEqual({ kind: 'manim', title: 'Waves', jobId: 'job1', state: 'rendering' });
    expect(toolVisual({ name: 'mcp__ally_chats__study_manim', status: 'success', parameters: { action: 'cancel' } }, result)).toBeNull();
  });
});
