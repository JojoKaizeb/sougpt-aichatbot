import Markdown from "react-markdown";
import gfm from "remark-gfm";
import math from "remark-math";
import katex from "rehype-katex";
import "katex/dist/katex.min.css";
import { components } from "./Markdown";
export default function MathText({ text }: { text: string }) {
  return (
    <Markdown
      components={components}
      remarkPlugins={[gfm, math]}
      rehypePlugins={[[katex, { trust: false }]]}
    >
      {text}
    </Markdown>
  );
}
