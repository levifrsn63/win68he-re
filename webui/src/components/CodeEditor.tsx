import { useRef } from "react";

const KW = /^(on|sequence|within|press|release|tap|type|wait|repeat|while|loop|if|else|led|stop|break|continue|let|all|self|off)$/i;
const VAL = /^(held|travel|time|random|key|await|true|false|and|or|not)$/i;

function highlight(src: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  const re = /(\/\/[^\n]*|#(?![0-9a-fA-F]{3}\b|[0-9a-fA-F]{6}\b)[^\n]*)|("(?:\\.|[^"\\])*"?)|(#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b)|(\d+(?:\.\d+)?(?:ms|mm|s|%)?)|([A-Za-z_][A-Za-z0-9_]*)|([^]?)/g;
  let m: RegExpExecArray | null, k = 0;
  while ((m = re.exec(src)) && m[0] !== "") {
    const [s, com, str, col, num, id] = m;
    if (com) out.push(<span key={k++} className="tk-com">{s}</span>);
    else if (str) out.push(<span key={k++} className="tk-str">{s}</span>);
    else if (col) out.push(<span key={k++} className="tk-col"><i style={{ background: s }} />{s}</span>);
    else if (num) out.push(<span key={k++} className="tk-num">{s}</span>);
    else if (id && KW.test(id)) out.push(<span key={k++} className="tk-kw">{s}</span>);
    else if (id && VAL.test(id)) out.push(<span key={k++} className="tk-val">{s}</span>);
    else out.push(s);
  }
  return out;
}

export default function CodeEditor({ value, onChange, errorLine }: { value: string; onChange: (v: string) => void; errorLine?: number }) {
  const pre = useRef<HTMLPreElement>(null);
  const gutter = useRef<HTMLDivElement>(null);
  const lines = value.split("\n").length;
  const sync = (e: React.UIEvent<HTMLTextAreaElement>) => {
    if (pre.current) { pre.current.scrollTop = e.currentTarget.scrollTop; pre.current.scrollLeft = e.currentTarget.scrollLeft; }
    if (gutter.current) gutter.current.scrollTop = e.currentTarget.scrollTop;
  };
  const onKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Tab") {
      e.preventDefault();
      const t = e.currentTarget, a = t.selectionStart, b = t.selectionEnd;
      onChange(value.slice(0, a) + "  " + value.slice(b));
      requestAnimationFrame(() => { t.selectionStart = t.selectionEnd = a + 2; });
    }
  };
  return (
    <div className="editor">
      <div className="gutter" ref={gutter}>
        {Array.from({ length: lines }, (_, i) => <div key={i} className={i + 1 === errorLine ? "bad" : ""}>{i + 1}</div>)}
      </div>
      <div className="code">
        <pre ref={pre} aria-hidden>{highlight(value)}{"\n"}</pre>
        <textarea value={value} spellCheck={false} onChange={(e) => onChange(e.target.value)} onScroll={sync} onKeyDown={onKey} />
      </div>
    </div>
  );
}
