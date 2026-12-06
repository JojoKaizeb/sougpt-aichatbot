import { useState } from "react";
import CodeMirror from "@uiw/react-codemirror";
import { Maximize2, Minimize2 } from "lucide-react";
import Highlight from "./Highlight";

const sample: Record<string, string> = {
  user_preference: "See the separate User Preference message.",
  model_name: "Vivace",
  available_capabilities: "Text chat, Artifact creation and revision",
  current_date: new Date().toISOString().slice(0, 10),
};
export default function PromptEditor({
  value,
  change,
}: {
  value: string;
  change: (value: string) => void;
}) {
  const [full, setFull] = useState(false);
  const [format, setFormat] = useState("text");
  return (
    <div
      className={full ? "prompt-editor fullscreen-editor" : "prompt-editor"}
      onKeyDown={(e) => {
        if (full && e.key === "Escape") {
          e.stopPropagation();
          setFull(false);
        }
      }}
    >
      <div className="section-heading">
        <strong>System Prompt</strong>
        <button
          type="button"
          title={full ? "Keluar dari layar penuh" : "Layar penuh"}
          onClick={() => setFull(!full)}
        >
          {full ? <Minimize2 /> : <Maximize2 />}
        </button>
      </div>
      <CodeMirror
        value={value}
        height={full ? "min(62vh, 720px)" : "260px"}
        theme={
          document.documentElement.dataset.theme === "light" ? "light" : "dark"
        }
        basicSetup={{
          lineNumbers: true,
          history: true,
          foldGutter: false,
          autocompletion: false,
        }}
        onChange={change}
        aria-label="System Prompt"
      />
      <div className="prompt-meta">
        <span>{value.length.toLocaleString("id-ID")} karakter</span>
        <span>Ctrl / ⌘ + Z untuk urungkan</span>
      </div>
      <details>
        <summary>Variabel dan pratinjau</summary>
        <div className="button-row">
          {Object.keys(sample).map((name) => (
            <code key={name} title={sample[name]}>
              {"{{" + name + "}}"}
            </code>
          ))}
        </div>
        <label>
          Format pratinjau
          <select value={format} onChange={(e) => setFormat(e.target.value)}>
            <option value="text">Teks</option>
            <option value="xml">XML</option>
            <option value="json">JSON</option>
            <option value="markdown">Markdown</option>
          </select>
        </label>
        <pre className="prompt-preview">
          <Highlight
            lang={format}
            text={value.replace(
              /\{\{(\w+)\}\}/g,
              (match, name: string) => sample[name] ?? match,
            )}
          />
        </pre>
      </details>
    </div>
  );
}
