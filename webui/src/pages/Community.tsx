import { useEffect, useState } from "react";
import { decodeShare, encodeShare, listShares, POST_TITLE, REPO, shareFile, type ShareKind } from "../community";
import { downloadProfile, PROFILE_LIMIT, readProfile, type Profile } from "../profiles";

export default function Community({ onProfile }: { onProfile: (profile: Profile) => void }) {
  const [posts, setPosts] = useState<Awaited<ReturnType<typeof listShares>> | null>(null);
  const [filter, setFilter] = useState<ShareKind | "all">("all");
  const [title, setTitle] = useState("");
  const [draft, setDraft] = useState<{kind: ShareKind; payload: string} | null>(null);
  const [message, setMessage] = useState("");
  const [loadError, setLoadError] = useState("");
  useEffect(() => {
    const abort = new AbortController();
    listShares(abort.signal).then(setPosts).catch((error) => {
      if (!abort.signal.aborted) setLoadError(String(error));
    });
    return () => abort.abort();
  }, []);
  const body = draft ? "Describe your setup here.\n\nmirage68:" + draft.payload : "";
  const postTitle = draft ? POST_TITLE[draft.kind] + " " + title.trim() : "";
  const postUrl = REPO + "/issues/new?" + new URLSearchParams({ title: postTitle, body });
  const visible = posts?.filter((post) => filter === "all" || filter === post.kind);

  return <div className="page community-page">
    <div className="section-heading"><h1>Community exchange</h1><p>Find a preset for your board or share a setup of your own.</p></div>
    <div className="community-grid">
      <section className="card">
        <div className="community-heading"><h3>Latest shares</h3><label>Show <select value={filter}
          onChange={e => setFilter(e.target.value as typeof filter)}>
          <option value="all">All</option><option value="profile">Presets</option><option value="scripts">Scripts</option>
        </select></label></div>
        {loadError && <p role="status">{loadError} <a href={REPO + "/issues"}>Open GitHub issues</a></p>}
        {!posts && !loadError && <p role="status">Loading community posts…</p>}
        {visible?.length === 0 && <p className="muted">No matching shares yet.</p>}
        {visible?.map(post => <article className="exchange-item" key={post.number}>
          <div><h4>{post.title || "Untitled share"}</h4>
            <p className="hint">{post.kind === "profile" ? "Preset" : "Scripts"} · @{post.author}</p></div>
          <div className="btnrow">
            <button className="btn" onClick={async () => {
              try {
                const item = await decodeShare(post.encoded);
                if (item.kind !== post.kind) throw new Error("The attachment type does not match the post.");
                if (item.kind === "profile") onProfile(readProfile(item.text));
                else downloadProfile(item.text, "mirage68-community-scripts.json");
              } catch (error) { setMessage(String(error)); }
            }}>{post.kind === "profile" ? "Review preset" : "Download scripts"}</button>
            <a href={post.url} className="btn" target="_blank" rel="noreferrer">Discuss ({post.comments})</a>
          </div>
        </article>)}
      </section>
      <section className="card">
        <h3>Share a preset or script pack</h3>
        <p>Start with a JSON export from Profiles or Scripts. GitHub handles public posting and comments.</p>
        <label className="flash-file">Post title <input value={title} maxLength={80} onChange={e => setTitle(e.target.value)} /></label>
        <label className="flash-file">Choose an export <input type="file" accept=".json,application/json"
          onChange={async event => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (!file) return;
            setDraft(null);
            setMessage("");
            try {
              if (file.size > PROFILE_LIMIT) throw new Error("File exceeds 64 KB.");
              const item = shareFile(await file.text());
              setDraft({kind: item.kind, payload: await encodeShare(item.text)});
            } catch (error) { setMessage(String(error)); }
          }} /></label>
        {draft && title.trim() && (postUrl.length < 7500
          ? <a className="btn primary" href={postUrl} target="_blank" rel="noreferrer">Review post on GitHub</a>
          : <><p>Copy this content into a GitHub issue. Keep the title and attachment line intact.</p>
            <textarea readOnly aria-label="Post title and body" value={postTitle + "\n\n" + body} />
            <a className="btn primary" href={REPO + "/issues/new?" + new URLSearchParams({title: postTitle})}
              target="_blank" rel="noreferrer">Open GitHub issue draft</a></>)}
        {message && <p role="status">{message}</p>}
      </section>
    </div>
  </div>;
}
