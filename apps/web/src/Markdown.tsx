import {
  memo,
  lazy,
  Suspense,
  useState,
  isValidElement,
  type ReactNode,
  type ReactElement,
} from "react";
import Markdown from "react-markdown";
import gfm from "remark-gfm";
const MathText = lazy(() => import("./MathText"));
function Code({ children }: { children?: ReactNode }) {
  const [expanded, set] = useState(false),
    el = isValidElement(children)
      ? (children as ReactElement<{ children: string; className?: string }>)
      : null;
  const text = String(el?.props.children || ""),
    lang = el?.props.className?.replace("language-", "") || "text";
  const Highlight = Highlighted;
  return (
    <section className="code">
      <header>
        {lang}
        <button onClick={() => navigator.clipboard.writeText(text)}>
          Salin
        </button>
      </header>
      <pre style={{ maxHeight: expanded ? "none" : 320 }}>
        <Suspense fallback={text}>
          <Highlight lang={lang} text={text} />
        </Suspense>
      </pre>
      {text.split("\n").length > 12 && (
        <button onClick={() => set(!expanded)}>
          {expanded ? "Ringkas" : "Perluas"}
        </button>
      )}
    </section>
  );
}
const Highlighted = lazy(() => import("./Highlight"));
export const components = { pre: Code };
export default memo(function Render({ text }: { text: string }) {
  return /\$[^$\n]+\$|\$\$/.test(text) ? (
    <Suspense fallback={text}>
      <MathText text={text} />
    </Suspense>
  ) : (
    <Markdown remarkPlugins={[gfm]} components={components}>
      {text}
    </Markdown>
  );
});
