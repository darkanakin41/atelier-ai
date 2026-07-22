import { renderMarkdown } from "@/lib/markdown";
import { MarkdownHtml } from "@/components/molecules/MarkdownHtml";

const PROSE =
  "font-mono text-[10px] leading-relaxed break-words text-muted-foreground/80 " +
  "[&_strong]:text-foreground [&_a]:text-[var(--primary)] [&_a]:underline [&_a]:underline-offset-2 " +
  "[&_a.wikilink]:text-muted-foreground/70 [&_a.wikilink]:no-underline [&_a.wikilink]:border-b [&_a.wikilink]:border-dashed [&_a.wikilink]:border-muted-foreground/30 [&_a.wikilink]:cursor-default " +
  "[&_p]:my-1.5 [&_ul]:my-1.5 [&_ul]:list-disc [&_ul]:pl-4 [&_ol]:my-1.5 [&_ol]:list-decimal [&_ol]:pl-4 [&_li]:my-0.5 " +
  "[&_code]:rounded [&_code]:bg-muted/50 [&_code]:px-1 [&_code]:py-px " +
  "[&_pre]:my-2 [&_pre]:overflow-x-auto [&_pre]:rounded [&_pre]:bg-muted/30 [&_pre]:p-2 [&_pre_code]:bg-transparent [&_pre_code]:p-0 " +
  "[&_pre.mermaid]:flex [&_pre.mermaid]:justify-center [&_pre.mermaid]:bg-transparent [&_pre.mermaid]:p-0 " +
  "[&_blockquote]:my-1.5 [&_blockquote]:border-l-2 [&_blockquote]:border-border [&_blockquote]:pl-2 " +
  "[&_h1]:mt-3 [&_h1]:mb-1 [&_h1]:text-[12px] [&_h1]:font-semibold [&_h1]:text-foreground " +
  "[&_h2]:mt-3 [&_h2]:text-[11px] [&_h2]:font-semibold [&_h2]:text-foreground " +
  "[&_h3]:text-[10px] [&_h3]:font-semibold [&_h3]:text-foreground " +
  "[&_table]:my-2 [&_th]:border [&_th]:border-border [&_th]:px-1.5 [&_td]:border [&_td]:border-border [&_td]:px-1.5";

export function Markdown({ children }: { children: string }) {
  return <MarkdownHtml className={PROSE} html={renderMarkdown(children)} />;
}
