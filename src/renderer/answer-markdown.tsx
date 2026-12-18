import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

const plugins = [remarkGfm];

function externalUrl(value?: string): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    if ((url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password) {
      return url.href;
    }
  } catch { /* Relative and malformed destinations remain text. */ }
}

export function AnswerMarkdown({ text }: { text: string }) {
  return <div className="chat-markdown">
    <Markdown remarkPlugins={plugins} skipHtml components={{
      table: ({ children }) => <div className="chat-table-scroll"><table>{children}</table></div>,
      a: ({ href, title, children }) => {
        const url = externalUrl(href);
        return url ? <a href={url} title={title} target="_blank" rel="noopener noreferrer">{children}</a> : <span>{children}</span>;
      },
      img: ({ src, alt }) => {
        const url = externalUrl(typeof src === 'string' ? src : undefined);
        return url ? <a href={url} target="_blank" rel="noopener noreferrer">{alt || 'Abrir imagem'}</a> : <span>{alt}</span>;
      },
    }}>{text}</Markdown>
  </div>;
}
