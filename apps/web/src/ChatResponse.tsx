import { lazy, Suspense, useEffect, useState } from "react";
import { useStore, type StoreApi } from "zustand";
import { ChevronDown } from "lucide-react";

const Markdown = lazy(() => import("./Markdown"));
export type ResponseState = {
  text: string;
  reasoning: string;
  started: number;
  duration: number | null;
};

export function Reasoning({
  reasoning,
  started,
  duration,
}: Pick<ResponseState, "reasoning" | "started" | "duration">) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!started || duration !== null) return;
    const tick = () => setSeconds(Math.floor((Date.now() - started) / 1000));
    tick();
    const timer = setInterval(tick, 500);
    return () => clearInterval(timer);
  }, [started, duration]);
  if (!reasoning) return null;
  return (
    <details className="reasoning">
      <summary>
        <img
          className={duration === null ? "working" : ""}
          src="/icon.svg"
          alt=""
        />
        {duration === null
          ? "Berpikir · " + seconds + " dtk"
          : "Berpikir selama " +
            Math.max(1, Math.round(duration / 1000)) +
            " dtk"}
        <ChevronDown size={15} />
      </summary>
      <div>{reasoning}</div>
    </details>
  );
}

export function Answer({ text }: { text: string }) {
  const visible = text.replace(
    /\x60\x60\x60sougpt-artifact(?:\s*\n[\s\S]*?(?:\n\x60\x60\x60|$))?/g,
    "",
  );
  return (
    <Suspense fallback={visible}>
      <Markdown text={visible} />
    </Suspense>
  );
}

export function LiveAnswer({ stream }: { stream: StoreApi<ResponseState> }) {
  const state = useStore(stream);
  return (
    <article className="chat-turn assistant live-turn" aria-busy="true">
      <Reasoning {...state} />
      {!state.text && !state.reasoning && (
        <div className="generating" role="status">
          <img className="working" src="/icon.svg" alt="" />
          SouGPT sedang menjawab…
        </div>
      )}
      {state.text && (
        <div className="message assistant">
          <Answer text={state.text} />
        </div>
      )}
    </article>
  );
}
