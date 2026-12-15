// The markdown rendering stack (streamdown + shiki code highlighting + katex)
// is the heaviest part of the renderer. Keep it in its own chunk and load it on
// first use so app startup never pays for it.
import MarkdownImage, { chatUrlTransform, remarkLocalImages } from '@/components/chat/MarkdownImage';
import ChatLink, { documentPrefix, visualizationPrefix } from '@/components/chat/ChatLink';
import { mathMarkdown } from '@/lib/mathMarkdown';
import { richRenderers } from '@/components/chat/RichBlock';
import { defaultRemarkPlugins, defaultComponents } from 'streamdown';
import { code } from '@streamdown/code';
import { createMathPlugin } from '@streamdown/math';
import 'katex/dist/katex.min.css';
import { Streamdown } from 'streamdown';
import type { ComponentProps } from 'react';

const math = createMathPlugin({ singleDollarTextMath: true });

// Code highlighting + math, plus Ally's universal diagram/artifact blocks (mermaid, svg, html, three)
// rendered in the study board's sandbox instead of Streamdown's own mermaid plugin.
const streamdownPlugins = { code, math, renderers: richRenderers };
const chatRemarkPlugins = [...Object.values(defaultRemarkPlugins), remarkLocalImages];

/** Expanded chat replies: the full markdown renderer with Ally's links and images. */
export default function StreamdownResponse({ className, children, ...props }: ComponentProps<typeof Streamdown>) {
  return (
    <Streamdown
      className={className}
      plugins={streamdownPlugins}
      remarkPlugins={chatRemarkPlugins}
      urlTransform={chatUrlTransform}
      components={{ a: props => (props.href?.startsWith(documentPrefix) || props.href?.startsWith(visualizationPrefix)) ? <ChatLink {...props} /> : <defaultComponents.a {...props} />, img: (props: Record<string, unknown> | { src?: string; alt?: string; title?: string }) => <MarkdownImage src={typeof props.src === 'string' ? props.src : undefined} alt={typeof props.alt === 'string' ? props.alt : undefined} title={typeof props.title === 'string' ? props.title : undefined} /> }}
      {...props}
    >{typeof children === 'string' ? mathMarkdown(children) : children}</Streamdown>
  );
}

/** Thinking/reasoning blocks: markdown without the chat-specific link handling. */
export function StreamdownThinking({ children, ...props }: ComponentProps<typeof Streamdown>) {
  return <Streamdown plugins={streamdownPlugins} {...props}>{children}</Streamdown>;
}
