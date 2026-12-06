import hljs from "highlight.js/lib/common";
import "highlight.js/styles/github-dark.css";
export default function Highlight({
  text,
  lang,
}: {
  text: string;
  lang: string;
}) {
  return hljs.getLanguage(lang) ? (
    <code
      dangerouslySetInnerHTML={{
        __html: hljs.highlight(text, { language: lang }).value,
      }}
    />
  ) : (
    <code>{text}</code>
  );
}
